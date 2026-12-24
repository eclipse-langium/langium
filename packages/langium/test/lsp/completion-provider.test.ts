/******************************************************************************
 * Copyright 2021 TypeFox GmbH
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 ******************************************************************************/

import { describe, test, beforeEach, expect } from 'vitest';
import type { AstNode, AstNodeDescription, GrammarAST, LangiumDocument, Module, ReferenceInfo } from 'langium';
import { assertCondition, DefaultAstNodeDescriptionProvider, EmptyFileSystem, TextDocument } from 'langium';
import { createLangiumGrammarServices, createServicesForGrammar, type LangiumGrammarServices } from 'langium/grammar';
import { DefaultCompletionProvider } from 'langium/lsp';
import type { CompletionContext, LangiumServices, PartialLangiumServices } from 'langium/lsp';
import { clearDocuments, expectCompletion, parseHelper } from 'langium/test';
import type { CompletionItem } from 'vscode-languageserver';
import { MarkupContent } from 'vscode-languageserver';
import * as assert from 'assert';

describe('Langium completion provider', () => {

    const text = `
    <|>gramm<|>ar g hid<|>den(hiddenTerminal)
    X: name="X";
    terminal hiddenTerminal: /x/;
    `;

    const grammarServices = createLangiumGrammarServices(EmptyFileSystem).grammar;
    const completion = expectCompletion(grammarServices);

    test('Should find starting rule', async () => {
        await completion({
            text,
            index: 0,
            expectedItems: [
                'grammar',
                // The grammar name element has become optional, so all other keywords are also included
                'import',
                'entry',
                'fragment',
                'hidden',
                'terminal',
                'infix',
                'interface',
                'type'
            ]
        });
    });

    test('Should find grammar keyword inside grammar keyword', async () => {
        await completion({
            text,
            index: 1,
            expectedItems: [
                'grammar'
            ]
        });
    });

    test('Should find hidden keyword', async () => {
        await completion({
            text,
            index: 2,
            expectedItems: [
                'hidden'
            ]
        });
    });

    test('Should perform case insensitive prefix matching', async () => {
        const model = `
        grammar g
        Aaaa: name="A";
        aaaa: name="a";
        Bbbb: name="B";
        C: a=aa<|>aa;`;
        // We expect 'Aaaa' and 'aaaa' but not 'Bbbb'
        await completion({
            text: model,
            index: 0,
            expectedItems: [
                'Aaaa',
                'aaaa'
            ]
        });
    });

    test('Should not complete next feature directly after ID', async () => {
        const model = `
        grammar g<|>
        A: name<|>="A";
        B: "B";`;
        // The completion provider used to propose any referencable element here
        // It should not propose anything
        await completion({
            text: model,
            index: 0,
            expectedItems: []
        });
        await completion({
            text: model,
            index: 1,
            expectedItems: []
        });
    });
});

describe('Insert mode', () => {

    const text = `
    <|>gramm<|>ar g hid<|>den(hiddenTerminal)
    X: name="X";
    terminal hiddenTerminal: /x/;
    `;

    let grammarServices: LangiumGrammarServices;
    let completion: ReturnType<typeof expectCompletion>;

    beforeEach(async () => {
        grammarServices = createLangiumGrammarServices(EmptyFileSystem).grammar;
        completion = expectCompletion(grammarServices);
    });

    test('Without insert/replace mode', async () => {
        // Without language client, client capabilities are not specified
        // => insert/replace mode is not enabled here by default
        await completion({
            text,
            index: 1,
            expectedItems: [
                'grammar'
            ]
        });
        // check the positions, where to apply the proposed completion:
        await completion({
            text,
            index: 1,
            assert: (completions) => {
                expect(completions.items).toHaveLength(1);
                const edit = completions.items[0].textEdit;
                assertCondition(edit !== undefined);
                expect(edit.newText).toBe('grammar');
                assertCondition('range' in edit);
                const textDocument = grammarServices.shared.workspace.LangiumDocuments.all.toArray()[0].textDocument;
                // The TextEdit behaves like an "insert":
                // inserts the completion item at the cursor position and keeps the already existing "ar" right of the cursor
                expect(edit.range.start.character).toBe(4);
                expect(edit.range.end.character).toBe(9);
                const inserted = TextDocument.applyEdits(textDocument, [{ range: edit.range, newText: edit.newText }]);
                expect(inserted.includes('grammarar g hid'), inserted).toBe(true);
            }
        });
    });

    test('With insert/replace mode', async () => {
        // explicitly enable the insert/replace mode:
        grammarServices.shared.lsp.LanguageServer.initialize({
            processId: null,
            rootUri: null,
            capabilities: { textDocument: { completion: { completionItem: { insertReplaceSupport: true } }}}
        });
        await completion({
            text,
            index: 1,
            expectedItems: [
                'grammar'
            ]
        });
        // check the positions, where to apply the proposed completion:
        await completion({
            text,
            index: 1,
            assert: (completions) => {
                expect(completions.items).toHaveLength(1);
                const edit = completions.items[0].textEdit;
                assertCondition(edit !== undefined);
                expect(edit.newText).toBe('grammar');
                assertCondition('insert' in edit);
                const textDocument = grammarServices.shared.workspace.LangiumDocuments.all.toArray()[0].textDocument;
                // replace: replaces the current token and removes the already existing "ar" right of the cursor
                expect(edit.replace.start.character).toBe(4);
                expect(edit.replace.end.character).toBe(11);
                const replaced = TextDocument.applyEdits(textDocument, [{ range: edit.replace, newText: edit.newText }]);
                expect(replaced.includes('grammar g hid'), replaced).toBe(true);
                // insert: inserts the completion item at the cursor position and keeps the already existing "ar" right of the cursor
                expect(edit.insert.start.character).toBe(4);
                expect(edit.insert.end.character).toBe(9);
                const inserted = TextDocument.applyEdits(textDocument, [{ range: edit.insert, newText: edit.newText }]);
                expect(inserted.includes('grammarar g hid'), inserted).toBe(true);
            }
        });
    });
});

describe('Completion within alternatives', () => {

    test('Should show correct keywords in completion of entry rule', async () => {

        const grammar = `
        grammar g
        entry Main: a?='a' 'b' 'c' | a?='a' 'b' 'd';
        hidden terminal WS: /\\s+/;
        `;

        const services = await createServicesForGrammar({ grammar });
        const completion = expectCompletion(services);
        const text = '<|>a <|>b <|>c';

        await completion({
            text,
            index: 0,
            expectedItems: ['a']
        });
        await completion({
            text,
            index: 1,
            expectedItems: ['b']
        });
        await completion({
            text,
            index: 2,
            expectedItems: ['c', 'd']
        });
    });
    test('Should show correct keywords in completion of group', async () => {

        const grammar = `
        grammar g
        entry Main: ('a' a+=ID | 'b' b+=ID | 'c' c+=ID)*;
        hidden terminal WS: /\\s+/;
        terminal ID: /\\w+/;
        `;

        const services = await createServicesForGrammar({ grammar });
        const completion = expectCompletion(services);
        const text = '<|>a id1 <|>b id2 <|>c id3';

        await completion({
            text,
            index: 0,
            expectedItems: ['a', 'b', 'c']
        });
        await completion({
            text,
            index: 1,
            expectedItems: ['a', 'b', 'c']
        });
        await completion({
            text,
            index: 2,
            expectedItems: ['a', 'b', 'c']
        });
    });
    test('Should show correct cross reference and keyword in completion', async () => {

        const grammar = `
        grammar g
        entry Main: elements+=(Item | Ref)*;
        Item: 'item' name=ID;
        Ref: 'ref' (ref=[Item] | self?='self');
        terminal ID: /\\^?[_a-zA-Z][\\w_]*/;
        hidden terminal WS: /\\s+/;
        `;

        const services = await createServicesForGrammar({ grammar });
        const completion = expectCompletion(services);
        const text = 'item A ref <|>A';

        await completion({
            text,
            index: 0,
            expectedItems: ['A', 'self']
        });
    });

    test('Should remove duplicated entries', async () => {
        const grammar = `
        grammar g
        entry Model: (elements+=(Person | Greeting))*;
        Person: 'person' name=ID;
        // The following double 'person' assignment could lead to duplicated completion items
        Greeting: 'hello' (person1=[Person:ID] 'x' | person2=[Person:ID] 'y');

        terminal ID: /\\^?[_a-zA-Z][\\w_]*/;
        hidden terminal WS: /\\s+/;
        `;

        const services = await createServicesForGrammar({ grammar });
        const completion = expectCompletion(services);
        const text = `
        person A
        hello <|>
        `;

        await completion({
            text,
            index: 0,
            expectedItems: ['A']
        });
    });

    test('Should show documentation on completion items', async () => {
        const grammar = `
        grammar g
        entry Model: (elements+=(Person | Greeting))*;
        Person: 'person' name=ID;
        Greeting: 'hello' (person=[Person:ID]);
        terminal ID: /\\^?[_a-zA-Z][\\w_]*/;
        hidden terminal WS: /\\s+/;
        hidden terminal ML_COMMENT: /\\/\\*[\\s\\S]*?\\*\\//;
        `;

        const services = await createServicesForGrammar({ grammar });
        const completion = expectCompletion(services);
        const text = `
        /** Hello this is A */
        person A
        hello <|>
        `;

        await completion({
            text,
            index: 0,
            expectedItems: ['Hello this is A'],
            itemToString: item => {
                assert.ok(MarkupContent.is(item.documentation), 'Completion item should be of type `MarkupContent`.');
                return item.documentation.value;
            }
        });
    });

    test('Should not remove same named NodeDescriptions', async () => {
        const grammar = `
        grammar g
        entry Model: (elements+=(Person | Greeting))*;
        Person: 'person' name=ID birth=INT;
        Greeting: 'hello' person=[Person:ID];

        terminal ID: /\\^?[_a-zA-Z][\\w_]*/;
        terminal INT: /\\d+/;
        hidden terminal WS: /\\s+/;
        `;

        const services = await createServicesForGrammar({
            grammar, module: {
                lsp: {
                    CompletionProvider: (services) => new class extends DefaultCompletionProvider {
                        override createReferenceCompletionItem(nodeDescription: AstNodeDescription, refInfo: ReferenceInfo, context: CompletionContext) {
                            // Use <name> <birth> as label
                            const label = nodeDescription.name + ' ' + (nodeDescription as AstNodeDescription & { birth: string }).birth;
                            return { ...super.createReferenceCompletionItem(nodeDescription, refInfo, context), label };
                        }
                    }(services),
                },
                workspace: {
                    AstNodeDescriptionProvider: (services) => new class extends DefaultAstNodeDescriptionProvider {
                        override createDescription(node: AstNode & { birth?: string }, name: string | undefined, document: LangiumDocument): AstNodeDescription & { birth?: string } {
                            // Add birth info to index
                            return { ...super.createDescription(node, name, document), birth: node.birth };
                        }
                    }(services)
                }
            } satisfies Module<LangiumServices, PartialLangiumServices>
        });
        const completion = expectCompletion(services);
        const text = `
        person John 1979
        person John 2023
        hello <|>
        `;

        await completion({
            text,
            index: 0,
            expectedItems: ['John 1979', 'John 2023']
        });
    });
});

describe('Completion for references in list properties', async () => {

    const grammar = `
    grammar ReferenceIndexTest

    entry Model: (entities+=Entity | imports+=Import | uses+=Use | names+=Names | paths+=Path)*;

    Entity: 'entity' name=ID;
    Import: 'import' path+=[Entity:ID] ('.' path+=[Entity:ID])*;
    Use: 'use' entity=[Entity:ID];
    Names: 'names' entities+=[Entity:FQN] (',' entities+=[Entity:FQN])*;
    Path: '->' '(' segments+=Segments ')';
    Segments: refs+=[+Entity:ID] ('/' refs+=[+Entity:ID])*;

    FQN returns string: ID ('.' ID)*;

    terminal ID: /[_a-zA-Z][\\w_]*/;
    hidden terminal WS: /\\s+/;
    `;

    let refInfos: ReferenceInfo[] = [];
    const services = await createServicesForGrammar({
        grammar, module: {
            lsp: {
                CompletionProvider: (services) => new class extends DefaultCompletionProvider {
                    protected override getReferenceCandidates(refInfo: ReferenceInfo, context: CompletionContext) {
                        refInfos.push(refInfo);
                        return super.getReferenceCandidates(refInfo, context);
                    }
                }(services)
            }
        } satisfies Module<LangiumServices, PartialLangiumServices>
    });
    const completion = expectCompletion(services);

    async function expectIndices(text: string, property: string, expected: Array<number | undefined>): Promise<void> {
        for (let index = 0; index < expected.length; index++) {
            refInfos = [];
            await completion({
                text: `entity a entity b entity c ${text}`,
                index,
                assert: () => expect(refInfos.map(e => [e.property, e.index])).toEqual([[property, expected[index]]]),
                disposeAfterCheck: true
            });
        }
    }

    test('Should provide the index of the first element', async () => {
        await expectIndices('import <|>', 'path', [0]);
        await expectIndices('import <|>a<|>', 'path', [0, 0]);
    });

    test('Should provide the index of a new last element', async () => {
        await expectIndices('import a.<|>', 'path', [1]);
        await expectIndices('import a.b.<|>', 'path', [2]);
        await expectIndices('import a . b . <|> import c', 'path', [2]);
    });

    test('Should provide the index of an existing element', async () => {
        await expectIndices('import <|>a<|>.<|>b<|>.<|>c<|>', 'path', [0, 0, 1, 1, 2, 2]);
    });

    test('Should provide the index of a missing element', async () => {
        await expectIndices('import a.<|>.c', 'path', [1]);
    });

    test('Should provide the index of an element parsed by a data type rule', async () => {
        await expectIndices('names a.b, <|>c<|>.d, <|>', 'entities', [1, 1, 2]);
    });

    test('Should provide the index of an element in a new AST node', async () => {
        await expectIndices('-> ( <|>', 'refs', [0]);
        await expectIndices('-> ( a/<|>b', 'refs', [1]);
    });

    test('Should not provide an index for a single reference', async () => {
        await expectIndices('use <|>a<|>', 'entity', [undefined, undefined]);
    });
});

describe('Path import completion', () => {

    const grammarServices = createLangiumGrammarServices(EmptyFileSystem).grammar;
    const completion = expectCompletion(grammarServices);
    const parse = parseHelper(grammarServices);
    let path = '';
    let text = '';

    beforeEach(async () => {
        await clearDocuments(grammarServices);
        const importedGrammar = "terminal ID: 'ID';";
        const document = await parse(importedGrammar);
        path = document.uri.path.substring(1);
        path = './' + path.substring(0, path.length - '.langium'.length);
        text = `
        grammar g
        import<|> <|>"<|>./<|>"
        entry Main: value=ID;
        `;
    });

    const testNames = [
        'Completes import before string start',
        'Completes import inside of string',
        'Completes import at the end of string'
    ];

    for (let i = 0; i < 3; i++) {
        const index = i + 1;
        test(testNames[i], async () => {
            await completion({
                text,
                index,
                expectedItems: [path]
            });
        });
    }

    test('Completes import keyword as expected', async () => {
        await completion({
            text,
            index: 0,
            expectedItems: ['import']
        });
    });
});

describe('Completion in data type rules', () => {

    test('Can perform completion for fully qualified names', async () => {
        const grammar = `
        grammar FQNCompletionTest

        entry Model:
            (persons+=Person | greetings+=Greeting)*;

        Person:
            'person' name=FQN;

        Greeting:
            'Hello' person=[Person:FQN] '!';

        FQN returns string: ID ('.' ID)*;

        hidden terminal WS: /\\s+/;
        terminal ID: /[_a-zA-Z][\\w_]*/;
        hidden terminal ML_COMMENT: /\\/\\*[\\s\\S]*?\\*\\//;
        `;

        const services = await createServicesForGrammar({ grammar });
        const completion = expectCompletion(services);

        const text = `
            person John.Miller
            person John.Smith.Junior
            person John.Smith.Senior

            Hello <|>John<|>.Smi<|>th.Jun<|>ior
            Hello <|>John./* Hello */ <|>Miller
        `;

        await completion({
            text: text,
            index: 0,
            expectedItems: [
                'John.Miller',
                'John.Smith.Junior',
                'John.Smith.Senior'
            ]
        });

        await completion({
            text: text,
            index: 1,
            expectedItems: [
                'John.Miller',
                'John.Smith.Junior',
                'John.Smith.Senior'
            ]
        });

        await completion({
            text: text,
            index: 2,
            expectedItems: [
                'John.Smith.Junior',
                'John.Smith.Senior'
            ]
        });

        await completion({
            text: text,
            index: 3,
            expectedItems: [
                'John.Smith.Junior'
            ]
        });

        await completion({
            text: text,
            index: 4,
            expectedItems: [
                'John.Miller',
                'John.Smith.Junior',
                'John.Smith.Senior'
            ]
        });

        // A comment within the FQN should prevent any completion from appearing
        await completion({
            text: text,
            index: 5,
            expectedItems: []
        });
    });

});

describe('Common prefixes', async () => {

    test('Can complete common prefixes in alternatives', async () => {
        const grammar = `
        grammar Test

        entry Model: (item+=A | item+=B)*;

        A: "a" "b" c="c";
        B: "a" "b" d="d";

        hidden terminal WS: /\\s+/;
        hidden terminal ML_COMMENT: /\\/\\*[\\s\\S]*?\\*\\//;
        `;

        const services = await createServicesForGrammar({ grammar });
        const completion = expectCompletion(services);
        const text = 'a b d <|>a <|>b <|>c';
        await completion({
            text,
            index: 0,
            expectedItems: ['a']
        });
        await completion({
            text,
            index: 1,
            expectedItems: ['b']
        });
        await completion({
            text,
            index: 2,
            expectedItems: ['c', 'd']
        });
    });

    test('Can complete common prefixes in alternatives for case insensitive language', async () => {
        const grammar = `
        grammar Test

        entry Model: (item+=A | item+=B)*;

        A: "a" "b" c="c";
        B: "a" "b" d="d";

        hidden terminal WS: /\\s+/;
        hidden terminal ML_COMMENT: /\\/\\*[\\s\\S]*?\\*\\//;
        `;

        const languageMetaData = {
            caseInsensitive: true,
            fileExtensions: ['.txt'],
            languageId: 'UNKNOWN',
            mode: 'development' as const
        };

        const services = await createServicesForGrammar({ grammar, languageMetaData });
        const completion = expectCompletion(services);
        const text = 'A b d <|>A <|>b <|>C';
        await completion({
            text,
            index: 0,
            expectedItems: ['a']
        });
        await completion({
            text,
            index: 1,
            expectedItems: ['b']
        });
        await completion({
            text,
            index: 2,
            expectedItems: ['c', 'd']
        });
    });

    test('Can enter and leave a rule in common prefixes', async () => {
        const grammar = `
        grammar Test

        entry Model: (item+=A | item+=B)*;

        A: "a" x=X c="c";
        B: "a" x=X d="d";

        X: var="b";

        hidden terminal WS: /\\s+/;
        hidden terminal ML_COMMENT: /\\/\\*[\\s\\S]*?\\*\\//;
        `;

        const services = await createServicesForGrammar({ grammar });
        const completion = expectCompletion(services);
        const text = 'a b d <|>a <|>b <|>c';
        await completion({
            text,
            index: 0,
            expectedItems: ['a']
        });
        // Ensures that we can enter the X rule within the common prefix
        await completion({
            text,
            index: 1,
            expectedItems: ['b']
        });
        // Ensures that we can leave the X rule to return to A/B
        await completion({
            text,
            index: 2,
            expectedItems: ['c', 'd']
        });
    });

    test('Can enter and leave annotation in a Java-like grammar', async () => {
        const grammar = `
        grammar Test

        entry Model: content+=Content*;

        Content:
            Interface | Class;

        Interface:
            Annotations? visility=Visibility? 'interface' name=ID ';';
        Class:
            Annotations? visility=Visibility? 'class' name=ID ';';
        fragment Annotations:
            annotations+=Annotation*;

        Visibility returns string: 'public' | 'internal';

        Annotation:
            '@' name=ID ('(' parameters+=AnnotationParameter (',' parameters+=AnnotationParameter)* ')')?;

        AnnotationParameter returns string: 'a' | 'b' | 'c';

        hidden terminal WS: /\\s+/;
        terminal ID: /[_a-zA-Z][\\w_]*/;
        `;

        const services = await createServicesForGrammar({ grammar,
            module: {
                lsp: {
                    // CompletionProvider that shows ALL completions for testing purposes
                    CompletionProvider: (services: LangiumServices) =>
                        new (class extends DefaultCompletionProvider {
                            protected override filterKeyword(
                                _context: CompletionContext,
                                _keyword: GrammarAST.Keyword
                            ): boolean {
                                return true;
                            }

                            protected override continueCompletion(_items: CompletionItem[]): boolean {
                                return true;
                            }
                        })(services),
                },
            },
        });
        const completion = expectCompletion(services);
        const text1 = `
        @description
        public interface Demo1;

        @description
        <|>public interface Demo2;
        `;

        await completion({
            text: text1,
            index: 0,
            expectedItems: [
                // Annotation arguments
                '(',
                // Another new annotation
                '@',
                // Visibility keywords
                'public', 'internal',
                // class or interface keyword
                'interface', 'class'
            ]
        });
        // Add space after "(" to ensure that the completion doesn't attempt to finish the "(" token
        const text2 = `
        @description( <|>a)
        @description( <|>b)
        public interface Demo3;
        `;
        await completion({
            text: text2,
            index: 0,
            expectedItems: ['a', 'b', 'c']
        });
        await completion({
            text: text2,
            index: 1,
            expectedItems: ['a', 'b', 'c']
        });
    });

});

describe('Infix rule completion', async () => {

    const grammar = `
        grammar Test
        entry Model: expr=Expr;
        Expr: BinaryExpr;
        infix BinaryExpr on PrimaryExpr:
            'a' | 'b' > 'c' | 'd';

        PrimaryExpr: value=('x' | 'y' | 'z');

        hidden terminal WS: /\\s+/;
    `;

    const services = await createServicesForGrammar({ grammar });
    const completion = expectCompletion(services);

    test('Should complete infix operators', async () => {
        const text = 'x <|>a y <|>b z';
        const items = ['a', 'b', 'c', 'd'];
        await completion({
            text,
            index: 0,
            expectedItems: items
        });
        await completion({
            text,
            index: 1,
            expectedItems: items
        });
    });

    test('Should complete primary expressions', async () => {
        const text = '<|>x a <|>y b <|>z';
        const items = ['x', 'y', 'z'];
        await completion({
            text,
            index: 0,
            expectedItems: items
        });
        await completion({
            text,
            index: 1,
            expectedItems: items
        });
        await completion({
            text,
            index: 2,
            expectedItems: items
        });
    });

});

describe('Completion for optional elements', async () => {

    test('Should complete correctly if whole rule content is optional', async () => {
        const grammar = `
            grammar Test

            entry Document:
                Annotation
                'document' name=ID;

            fragment Annotation:
                ('@annotation' annotation=ID)?;

            terminal ID: /[a-zA-Z]+/;

            hidden terminal WS: /\\s+/;
        `;
        const services = await createServicesForGrammar({ grammar });
        const completion = expectCompletion(services);
        const text = '';
        await completion({
            text,
            index: 0,
            expectedItems: ['@annotation', 'document']
        });
    });

    test('Should complete correctly if alternative content is only partially present', async () => {
        const grammar = `
            grammar Test

            entry Document: value=(RuleA | RuleB);

            RuleA: 'hello' 'world';
            RuleB: 'hello' 'world' 'and' 'you';

            hidden terminal WS: /\\s+/;
        `;
        const services = await createServicesForGrammar({ grammar });
        const completion = expectCompletion(services);
        await completion({
            text: 'hello world and <|>',
            index: 0,
            expectedItems: ['you']
        });
    });
});
