/******************************************************************************
 * Copyright 2023 TypeFox GmbH
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 ******************************************************************************/

import { EmptyFileSystem } from 'langium';
import { describe, expect, test } from 'vitest';
import type { CodeAction } from 'vscode-languageserver';
import { IssueCodes } from '../../../src/grammar/index.js';
import { createLangiumGrammarServices } from '../../../src/grammar/langium-grammar-module.js';
import { parseHelper, testCodeAction } from '../../../src/test/langium-test.js';
import { TextDocument } from '../../../src/workspace/documents.js';

const services = createLangiumGrammarServices(EmptyFileSystem);
const testCodeActions = testCodeAction(services.grammar);

// Some of these test data are exported, since they are reused for corresponding test cases for the grammar validation itself

export const beforeTwoAlternatives = grammarRuleVsType(`
    Person: Neighbor | Friend;
    Greeting: 'Hello' person=[Person:ID] '!';
`);

export const expectedTwoAlternatives = grammarRuleVsType(`
    type Person = Neighbor | Friend;
    Greeting: 'Hello' person=[Person:ID] '!';
`);

export const beforeSinglelternative = grammarRuleVsType(`
    Person: Neighbor;
    Greeting: 'Hello' person=[Person:ID] '!';
`);

export const expectedSingleAlternative = grammarRuleVsType(`
    type Person = Neighbor;
    Greeting: 'Hello' person=[Person:ID] '!';
`);

export const beforeAnotherRule = grammarRuleVsType(`
    Person: Neighbor | AnotherPerson;
    AnotherPerson: Friend;
    Greeting: 'Hello' person=[Person:ID] '!';
`);

export const expectedAnotherRule = grammarRuleVsType(`
    type Person = Neighbor | AnotherPerson;
    AnotherPerson: Friend;
    Greeting: 'Hello' person=[Person:ID] '!';
`);

export const beforeWithInfers = grammarRuleVsType(`
    Person infers PersonType: Neighbor | Friend;
    Greeting: 'Hello' person=[PersonType:ID] '!';
`);

export const expectedWithInfers = grammarRuleVsType(`
    type PersonType = Neighbor | Friend;
    Greeting: 'Hello' person=[PersonType:ID] '!';
`);

function grammarRuleVsType(body: string): string {
    return `
        grammar ParserRuleUsedOnlyForCrossReference
        entry Model: (persons+=Neighbor | friends+=Friend | greetings+=Greeting)*;
        Neighbor:   'neighbor'  name=ID;
        Friend:     'friend'    name=ID;
        ${body}
        hidden terminal WS: /\\s+/;
        terminal ID: /[_a-zA-Z][\\w_]*/;
    `;
}

describe('Langium grammar actions for validations: Parser rules used only as type in cross-references are not marked as unused, but with a hint suggesting a type declaration', () => {
    // these test cases target https://github.com/eclipse-langium/langium/issues/1309

    test('The parser rule has an implicitly inferred type: two alternatives', async () => {
        await testReplaceAction(beforeTwoAlternatives, expectedTwoAlternatives);
    });

    test('The parser rule has an implicitly inferred type: single alternative', async () => {
        await testReplaceAction(beforeSinglelternative, expectedSingleAlternative);
    });

    test('The parser rule used a nested rule', async () => {
        await testReplaceAction(beforeAnotherRule, expectedAnotherRule);
    });

    test('The parser rule has an explicitly inferred type (with two alternatives)', async () => {
        await testReplaceAction(beforeWithInfers, expectedWithInfers);
    });

    async function testReplaceAction(textBefore: string, textAfter: string) {
        const result = await testCodeActions(textBefore, IssueCodes.ParserRuleToTypeDecl, textAfter);
        const action = result.action;
        expect(action).toBeTruthy();
        expect(action!.title).toBe('Replace with type declaration');
    }
});

describe('Langium grammar actions for validations: Names should start with an upper case letter', () => {

    test('Updates rule calls and cross-references', async () => {
        await testUpperCaseAction(`
            entry Model: (items+=person | greetings+=Greeting)*;
            person: 'person' name=ID;
            Greeting: 'Hello' person=[person:ID] '!';
            terminal ID: /[_a-zA-Z][\\w_]*/;
        `, `
            entry Model: (items+=Person | greetings+=Greeting)*;
            Person: 'person' name=ID;
            Greeting: 'Hello' person=[Person:ID] '!';
            terminal ID: /[_a-zA-Z][\\w_]*/;
        `);
    });

    test('Updates terminal rule calls', async () => {
        await testUpperCaseAction(`
            entry Model: name=id;
            terminal id: LETTER+;
            terminal fragment LETTER: /[a-z]/;
        `, `
            entry Model: name=Id;
            terminal Id: LETTER+;
            terminal fragment LETTER: /[a-z]/;
        `);
    });

    test('Keeps the escape character of the name', async () => {
        await testUpperCaseAction(`
            entry Model: items+=^type*;
            ^type: 'type' name=ID;
            terminal ID: /[_a-zA-Z][\\w_]*/;
        `, `
            entry Model: items+=^Type*;
            ^Type: 'type' name=ID;
            terminal ID: /[_a-zA-Z][\\w_]*/;
        `);
    });

    test('Updates the grammar name', async () => {
        const result = await testCodeActions('grammar test\nentry Model: name="model";', IssueCodes.GrammarNameUppercase, 'grammar Test\nentry Model: name="model";');
        expect(result.action?.title).toBe('First letter to upper case');
    });

    test('Updates references in importing grammars', async () => {
        const grammarServices = createLangiumGrammarServices(EmptyFileSystem).grammar;
        const parse = parseHelper(grammarServices);
        const imported = await parse("person: 'person' name='name';", {
            documentUri: 'file:///person.langium',
            validation: true
        });
        const importing = await parse("grammar Test\nimport './person'\nentry Model: items+=person*;", {
            documentUri: 'file:///test.langium'
        });
        const diagnostics = imported.diagnostics!.filter(d => d.data?.code === IssueCodes.RuleNameUppercase);
        expect(diagnostics).toHaveLength(1);

        const actions = await grammarServices.lsp.CodeActionProvider!.getCodeActions(imported, {
            textDocument: { uri: imported.textDocument.uri },
            range: diagnostics[0].range,
            context: { diagnostics }
        });
        expect(actions).toHaveLength(1);
        const changes = (actions![0] as CodeAction).edit!.changes!;
        expect(TextDocument.applyEdits(imported.textDocument, changes[imported.textDocument.uri] ?? []))
            .toBe("Person: 'person' name='name';");
        expect(TextDocument.applyEdits(importing.textDocument, changes[importing.textDocument.uri] ?? []))
            .toBe("grammar Test\nimport './person'\nentry Model: items+=Person*;");
    });

    async function testUpperCaseAction(textBefore: string, textAfter: string) {
        const result = await testCodeActions(textBefore, IssueCodes.RuleNameUppercase, textAfter);
        expect(result.action?.title).toBe('First letter to upper case');
    }
});
