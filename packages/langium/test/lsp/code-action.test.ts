/******************************************************************************
 * Copyright 2026 TypeFox GmbH
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 ******************************************************************************/

import { DocumentState, URI } from 'langium';
import { createServicesForGrammar } from 'langium/grammar';
import { addCodeActionHandler, WorkspaceState, type CodeActionProvider, type ResolvingCodeActionProvider, type ServiceRequirement } from 'langium/lsp';
import { assert, describe, expect, test, vi } from 'vitest';
import { CancellationToken, Command, LSPErrorCodes, Range, ResponseError, type CodeAction, type CodeActionClientCapabilities, type Connection } from 'vscode-languageserver';

const grammar = `
grammar CodeActionTest
entry Model: name=ID;
terminal ID: /[a-zA-Z]+/;
hidden terminal WS: /\\s+/;
`;

const client: CodeActionClientCapabilities = {
    codeActionLiteralSupport: { codeActionKind: { valueSet: [] } },
    resolveSupport: { properties: ['edit'] },
    dataSupport: true
};

async function setup(options: {
    shared?: ResolvingCodeActionProvider;
    local?: CodeActionProvider;
    second?: CodeActionProvider;
    client?: CodeActionClientCapabilities;
    requiredState?: ServiceRequirement;
} = {}) {
    const services = await createServicesForGrammar({
        grammar,
        module: { lsp: { CodeActionProvider: () => options.local } },
        sharedModule: { lsp: { CodeActionProvider: () => options.shared } }
    });
    const { shared } = services;
    const secondLanguage = {
        ...services,
        LanguageMetaData: { ...services.LanguageMetaData, languageId: 'second', fileExtensions: ['.second'] },
        lsp: { ...services.lsp, CodeActionProvider: options.second }
    };
    shared.ServiceRegistry.register(secondLanguage);
    const onCodeAction = vi.fn<Connection['onCodeAction']>();
    const onCodeActionResolve = vi.fn<Connection['onCodeActionResolve']>();
    addCodeActionHandler({ onCodeAction, onCodeActionResolve } as unknown as Connection, shared, options.requiredState);

    const { capabilities } = await shared.lsp.LanguageServer.initialize({
        processId: null, rootUri: null, capabilities: { textDocument: { codeAction: options.client ?? client } }
    });
    const workspace = shared.workspace;
    await workspace.WorkspaceManager.initializeWorkspace([]);
    const document = workspace.LangiumDocumentFactory.fromString('Test', URI.parse('file:///test.txt'));
    const second = workspace.LangiumDocumentFactory.fromString('Test', URI.parse('file:///test.second'));
    workspace.LangiumDocuments.addDocument(document);
    workspace.LangiumDocuments.addDocument(second);
    await workspace.DocumentBuilder.build([document, second], { validation: true });
    const params = {
        textDocument: { uri: document.uri.toString() },
        range: Range.create(0, 0, 0, 4),
        context: { diagnostics: [] }
    };

    return {
        capabilities, workspace, document, second, params, onCodeActionResolve,
        provide: (target = document) => onCodeAction.mock.calls[0][0](
            { ...params, textDocument: { uri: target.uri.toString() } }, CancellationToken.None, undefined!, undefined!
        ),
        resolve: (action: CodeAction, token = CancellationToken.None) => onCodeActionResolve.mock.calls[0][0](action, token)
    };
}

describe('Code actions', () => {
    test.each([
        { name: 'no providers', shared: undefined, expected: false },
        { name: 'only a shared provider without resolution', shared: { getCodeActions: () => [] }, expected: true }
    ])('Advertises codeActionProvider=$expected with $name', async ({ shared, expected }) => {
        const context = await setup({ shared });
        expect(context.capabilities.codeActionProvider).toBe(expected);
        expect(context.onCodeActionResolve).not.toHaveBeenCalled();
    });

    test('Preserves language-specific commands and edits without enabling a local resolver', async () => {
        const actions = [Command.create('Run', 'test.run'), { title: 'Fix', edit: { changes: {} } }];
        const local = { getCodeActions: () => actions, resolveCodeAction: (action: CodeAction) => action };
        const second = { getCodeActions: () => [Command.create('Other', 'test.other')] };
        const context = await setup({ local, second });
        expect(context.capabilities.codeActionProvider).toBe(true);
        expect(context.onCodeActionResolve).not.toHaveBeenCalled();
        expect(await context.provide()).toEqual(actions);
        expect(await context.provide(context.second)).toEqual(second.getCodeActions());
    });

    test.each([{ result: undefined }, { result: [] }])('Does not fall back when the shared provider returns $result', async ({ result }) => {
        const local = { getCodeActions: vi.fn(() => []) };
        const context = await setup({ shared: { getCodeActions: () => result }, local });
        expect(await context.provide()).toEqual(result ?? null);
        expect(local.getCodeActions).not.toHaveBeenCalled();
    });

    test('Advertises a boolean to clients without code action literal support', async () => {
        const shared = { getCodeActions: () => [Command.create('Run', 'test.run')], resolveCodeAction: (action: CodeAction) => action };
        const context = await setup({ shared, client: {} });
        expect(context.capabilities.codeActionProvider).toBe(true);
        expect(await context.provide()).toEqual([Command.create('Run', 'test.run')]);
    });

    test('Resolves shared actions on demand with the original data and provider binding', async () => {
        const action = { title: 'Fix', data: { id: 42 } };
        const edit = { changes: {} };
        const shared = {
            edit,
            getCodeActions: vi.fn(() => [action]),
            resolveCodeAction: vi.fn(function(this: { edit: typeof edit }, item: CodeAction) {
                return { ...item, edit: this.edit };
            })
        };
        const context = await setup({ shared });
        expect(context.capabilities.codeActionProvider).toEqual({ resolveProvider: true });
        expect(context.onCodeActionResolve).toHaveBeenCalledTimes(1);
        const wait = vi.spyOn(context.workspace.DocumentBuilder, 'waitUntil');
        const actions = await context.provide();
        expect(actions).toEqual([{ title: 'Fix', data: { id: 42 } }]);
        expect(shared.getCodeActions).toHaveBeenCalledWith(context.document, context.params, CancellationToken.None);
        expect(wait).toHaveBeenCalledWith(DocumentState.Validated, context.document.uri, CancellationToken.None);
        expect(shared.resolveCodeAction).not.toHaveBeenCalled();

        assert(Array.isArray(actions) && !Command.is(actions[0]));
        const selected = actions[0];
        expect(await context.resolve(selected)).toEqual({ title: 'Fix', data: { id: 42 }, edit });
        expect(wait).toHaveBeenCalledWith(DocumentState.Validated, CancellationToken.None);
        expect(shared.resolveCodeAction).toHaveBeenCalledWith(selected, CancellationToken.None);
    });

    test('Uses the configured workspace phase and preserves provider errors', async () => {
        const error = new ResponseError(LSPErrorCodes.RequestFailed, 'Action is stale');
        const shared = { getCodeActions: () => [], resolveCodeAction: () => Promise.reject(error) };
        const context = await setup({ shared, requiredState: WorkspaceState.Linked });
        const wait = vi.spyOn(context.workspace.DocumentBuilder, 'waitUntil');
        expect(await context.resolve({ title: 'Fix' })).toBe(error);
        expect(wait).toHaveBeenCalledWith(DocumentState.Linked, CancellationToken.None);
    });

    test('Skips the resolver when cancelled', async () => {
        const shared = { getCodeActions: () => [], resolveCodeAction: vi.fn((action: CodeAction) => action) };
        const context = await setup({ shared });
        expect(await context.resolve({ title: 'Fix' }, CancellationToken.Cancelled)).toMatchObject({ code: LSPErrorCodes.RequestCancelled });
        expect(shared.resolveCodeAction).not.toHaveBeenCalled();
    });
});
