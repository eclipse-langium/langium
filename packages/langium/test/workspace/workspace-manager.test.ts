/******************************************************************************
 * Copyright 2026 TypeFox GmbH
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 ******************************************************************************/

import type { WorkspaceFolder } from 'langium';
import { DocumentState, URI } from 'langium';
import { createServicesForGrammar } from 'langium/grammar';
import { VirtualFileSystemProvider } from 'langium/test';
import { afterEach, describe, expect, test, vi } from 'vitest';

describe('DefaultWorkspaceManager', () => {
    const grammar = `
        grammar Test
        entry Model:
            items+=Item*;
        Item:
            'item' name=ID;
        terminal ID: /[_a-zA-Z][\\w_]*/;
        hidden terminal WS: /\\s+/;
    `;
    const workspaceFolder: WorkspaceFolder = { name: 'test', uri: 'file:///workspace' };
    const keptUri = URI.parse('file:///workspace/kept.txt');
    const vanishedUri = URI.parse('file:///workspace/vanished.txt');

    async function createServices() {
        const fileSystem = new VirtualFileSystemProvider();
        fileSystem.insert(keptUri, 'item a');
        fileSystem.insert(vanishedUri, 'item b');
        const services = await createServicesForGrammar({
            grammar,
            sharedModule: {
                workspace: {
                    FileSystemProvider: () => fileSystem
                }
            }
        });
        return { fileSystem, shared: services.shared };
    }

    afterEach(() => {
        vi.restoreAllMocks();
    });

    test('skips a file that cannot be read during startup', async () => {
        const { fileSystem, shared } = await createServices();
        const workspaceManager = shared.workspace.WorkspaceManager;
        const documents = shared.workspace.LangiumDocuments;
        const readFile = fileSystem.readFile.bind(fileSystem);
        // The file is listed when the folder is traversed, but deleted before it is read
        const readSpy = vi.spyOn(fileSystem, 'readFile').mockImplementation(async uri => {
            if (uri.toString() === vanishedUri.toString()) {
                fileSystem.delete(vanishedUri);
                throw new Error('ENOENT: no such file or directory');
            }
            return readFile(uri);
        });
        const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);

        await workspaceManager.initializeWorkspace([workspaceFolder]);

        await expect(workspaceManager.ready).resolves.toBeUndefined();
        expect(documents.getDocument(keptUri)?.state).toBeGreaterThanOrEqual(DocumentState.Linked);
        expect(documents.hasDocument(vanishedUri)).toBe(false);
        expect(consoleError).toHaveBeenCalledWith(expect.stringContaining(vanishedUri.toString(true)), expect.any(Error));

        // The file is created again and reported as changed
        readSpy.mockRestore();
        fileSystem.insert(vanishedUri, 'item b');
        await shared.workspace.DocumentBuilder.update([vanishedUri], []);

        expect(documents.getDocument(vanishedUri)?.state).toBeGreaterThanOrEqual(DocumentState.Linked);
    });

    test('loads a file that is recreated after a failed read', async () => {
        const { fileSystem, shared } = await createServices();
        const workspaceManager = shared.workspace.WorkspaceManager;
        const readFile = fileSystem.readFile.bind(fileSystem);
        let failedOnce = false;
        // The first read fails, but the file is back by the time it is checked
        vi.spyOn(fileSystem, 'readFile').mockImplementation(async uri => {
            if (uri.toString() === vanishedUri.toString() && !failedOnce) {
                failedOnce = true;
                throw new Error('ENOENT: no such file or directory');
            }
            return readFile(uri);
        });

        await workspaceManager.initializeWorkspace([workspaceFolder]);

        expect(failedOnce).toBe(true);
        expect(shared.workspace.LangiumDocuments.getDocument(vanishedUri)?.state).toBeGreaterThanOrEqual(DocumentState.Linked);
    });

    test('fails the startup if a file that exists cannot be loaded', async () => {
        const { shared } = await createServices();
        const workspaceManager = shared.workspace.WorkspaceManager;
        const parser = shared.ServiceRegistry.getServices(keptUri).parser.AsyncParser;
        const parse = parser.parse.bind(parser);
        const failure = new Error('parser failed');
        // A failure other than reading the file, e.g. a bug in the parser, must not be mistaken for a vanished file
        vi.spyOn(parser, 'parse').mockImplementation(async (text, token) => {
            if (text === 'item b') {
                throw failure;
            }
            return parse(text, token);
        });

        await expect(workspaceManager.initializeWorkspace([workspaceFolder])).rejects.toBe(failure);
        await expect(workspaceManager.ready).resolves.toBeUndefined();
    });

    test('resolves ready only after all documents have finished loading', async () => {
        const { shared } = await createServices();
        const workspaceManager = shared.workspace.WorkspaceManager;
        const documents = shared.workspace.LangiumDocuments;
        const parser = shared.ServiceRegistry.getServices(keptUri).parser.AsyncParser;
        const parse = parser.parse.bind(parser);
        const failure = new Error('parser failed');
        // One document fails while another one is still loading
        vi.spyOn(parser, 'parse').mockImplementation(async (text, token) => {
            if (text === 'item b') {
                throw failure;
            }
            await new Promise(resolve => setTimeout(resolve, 20));
            return parse(text, token);
        });
        const keptWhenReady = workspaceManager.ready.then(() => documents.hasDocument(keptUri));

        await expect(workspaceManager.initializeWorkspace([workspaceFolder])).rejects.toBe(failure);

        // Otherwise a document update waiting for `ready` could run before the slow document is added
        expect(await keptWhenReady).toBe(true);
    });

    test('resolves ready even if the startup fails', async () => {
        const { shared } = await createServices();
        const workspaceManager = shared.workspace.WorkspaceManager;
        const failure = new Error('startup failed');
        vi.spyOn(workspaceManager as unknown as { loadAdditionalDocuments: () => Promise<void> }, 'loadAdditionalDocuments')
            .mockRejectedValue(failure);

        await expect(workspaceManager.initializeWorkspace([workspaceFolder])).rejects.toBe(failure);

        // Otherwise every document update, which waits for `ready`, would be blocked
        await expect(workspaceManager.ready).resolves.toBeUndefined();
    });
});
