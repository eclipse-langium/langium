/******************************************************************************
 * Copyright 2021 TypeFox GmbH
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 ******************************************************************************/

import type { CodeAction, CodeActionParams, Command } from 'vscode-languageserver';
import type { CancellationToken } from '../utils/cancellation.js';
import type { MaybePromise } from '../utils/promise-utils.js';
import type { LangiumDocument } from '../workspace/documents.js';

export interface CodeActionProvider {
    /**
     * Handle a code action request.
     *
     * @throws `OperationCancelled` if cancellation is detected during execution
     * @throws `ResponseError` if an error is detected that should be sent as response to the client
     */
    getCodeActions(document: LangiumDocument, params: CodeActionParams, cancelToken?: CancellationToken): MaybePromise<Array<Command | CodeAction> | undefined>;
}

/**
 * Implement `resolveCodeAction` to defer expensive work, such as computing workspace edits,
 * until the client asks to resolve an action.
 * Register as `LangiumSharedServices.lsp.CodeActionProvider`.
 * Takes precedence over language-specific providers, even when it returns no actions.
 *
 * Langium registers `resolveCodeAction` before `LanguageServer.onInitialize` fires.
 * In `getCodeActions`, only defer properties listed in the client's `textDocument.codeAction.resolveSupport.properties`.
 * Check `dataSupport` before relying on `CodeAction.data` to preserve context.
 */
export interface ResolvingCodeActionProvider extends CodeActionProvider {
    /**
     * Resolve an action returned by this provider. Implementations must handle missing
     * or stale context and leave existing properties unchanged.
     *
     * Called under an immediate read lock after the configured `CodeActionProvider` phase
     * is reached across the workspace.
     *
     * @throws `OperationCancelled` if cancellation is detected during execution
     * @throws `ResponseError` if an error is detected that should be sent as response to the client
     */
    resolveCodeAction?(action: CodeAction, cancelToken?: CancellationToken): MaybePromise<CodeAction>;
}
