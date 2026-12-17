/******************************************************************************
 * Copyright 2023 TypeFox GmbH
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 ******************************************************************************/

import { describe, test } from 'vitest';
import { EmptyFileSystem } from 'langium';
import { createLangiumGrammarServices } from 'langium/grammar';
import { expectFormatting } from 'langium/test';

const services = createLangiumGrammarServices({ ...EmptyFileSystem }).grammar;
const formatting = expectFormatting(services);

describe('Langium grammar formatting tests', () => {

    test('Should format simple grammar correctly', async () => {
        await formatting({
            before: 'grammar T\nA:val=ID;',
            after: 'grammar T\nA:\n    val=ID;'
        });
    });

    test('Should format more complex grammar correctly', async () => {
        await formatting({
            before: `grammar T
A:'a' aval=ID;B:'b' bval=ID;terminal ID: /[a-zA-Z_]\\w*/;`,
            after: `grammar T
A:
    'a' aval=ID;
B:
    'b' bval=ID;
terminal ID: /[a-zA-Z_]\\w*/;`
        });
    });

    // Added to guard against #912 (Grammar formatter deletes code)
    test('Should not format syntactically incorrect grammar', async () => {
        await formatting({
            before: `grammar Code
Param: name=ID
hidden terminal WS: /\\s+/;
terminal ID: /[_a-zA-Z][\\w_]*/;`,
            after: `grammar Code
Param: name=ID
hidden terminal WS: /\\s+/;
terminal ID: /[_a-zA-Z][\\w_]*/;`
        });
    });

    const missingSemicolon = `grammar Code
P1: 'p1' a=ID;
P2: 'p2' b=ID
hidden terminal WS: /\\s+/;
terminal ID: /[_a-zA-Z][\\w_]*/;
P3: 'p3' c=ID;`;

    test('Should allow formatting a range before a parser error', async () => {
        await formatting({
            before: missingSemicolon,
            after: `grammar Code
P1:
    'p1' a=ID;
P2: 'p2' b=ID
hidden terminal WS: /\\s+/;
terminal ID: /[_a-zA-Z][\\w_]*/;
P3: 'p3' c=ID;`,
            range: { start: { line: 0, character: 0 }, end: { line: 1, character: 14 } }
        });
    });

    test.each([
        { startLine: 0, endLine: 3, character: 0 },
        { startLine: 0, endLine: 3, character: 26 },
        { startLine: 0, endLine: 4, character: 0 },
        { startLine: 5, endLine: 5, character: 14 }
    ])('Should skip ranges ending on or after the first parser error line ($endLine, $character)', async ({ startLine, endLine, character }) => {
        await formatting({
            before: missingSemicolon,
            after: missingSemicolon,
            range: { start: { line: startLine, character: 0 }, end: { line: endLine, character } }
        });
    });

    test('Should allow formatting up to the line before a lexer error', async () => {
        const before = "grammar T\nA:val='a';\n§";
        const start = { line: 0, character: 0 };
        await formatting({
            before,
            after: "grammar T\nA:\n    val='a';\n§",
            range: { start, end: { line: 1, character: 10 } }
        });
        await formatting({
            before,
            after: before,
            range: { start, end: { line: 2, character: 1 } }
        });
    });

});
