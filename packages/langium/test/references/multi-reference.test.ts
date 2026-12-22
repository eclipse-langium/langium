/******************************************************************************
 * Copyright 2024 TypeFox GmbH
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 ******************************************************************************/

import { describe, test, expect, afterEach } from 'vitest';
import { createServicesForGrammar } from 'langium/grammar';
import { clearDocuments, parseHelper } from 'langium/test';
import { expandToString } from 'langium/generate';
import { AstUtils, type MultiReference, TextDocument, URI } from 'langium';

const languageService = await createServicesForGrammar({
    grammar: `
        grammar test
        entry Model: (persons+=Person | greetings+=Greeting | groups+=Group | uses+=Use)*;
        Person: 'person' name=ID;
        Greeting: 'hello' person=[+Person:ID];
        Group: 'group' persons+=[+Person:ID];
        Use: 'use' person=[Person:ID];
        terminal ID: /[\\w]+/;
        hidden terminal WS :/\\s+/;
    `
});
const references = languageService.references.References;
const parse = parseHelper(languageService);

describe('Multi Reference', () => {

    const text = expandToString`
        person Alice
        person Bob
        person Alice

        hello Alice
    `.trim();

    afterEach(() => {
        clearDocuments(languageService);
    });

    test('Can reference multiple elements', async () => {
        const document = await parse(text);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const model = document.parseResult.value as any;
        expect(model.persons).toHaveLength(3);
        expect(model.greetings).toHaveLength(1);
        const greeting = model.greetings[0];
        const ref = greeting.person as MultiReference;
        expect(ref).toBeDefined();
        expect(ref.error).toBeUndefined();
        expect(ref.items).toHaveLength(2);
        expect(ref.items[0].ref).toHaveProperty('name', 'Alice');
        expect(ref.items[0].ref.$cstNode?.range.start.line).toBe(0);
        expect(ref.items[1].ref).toHaveProperty('name', 'Alice');
        expect(ref.items[1].ref.$cstNode?.range.start.line).toBe(2);
    });

    test('Can stream array-valued multi-references', async () => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const group = ((await parse('person Alice group Alice')).parseResult.value as any).groups[0];
        expect(AstUtils.streamReferences(group).toArray()).toHaveLength(1);
    });

    test('Uses prototype accessors for multi references', async () => {
        const document = await parse(text);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const model = document.parseResult.value as any;
        const ref = model.greetings[0].person as MultiReference;
        const descriptor = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(ref), 'items');

        expect(Object.prototype.hasOwnProperty.call(ref, 'items')).toBe(false);
        expect(descriptor?.get).toBeTypeOf('function');
        expect(ref.items).toHaveLength(2);
    });

    test('Can find multiple declarations for the reference', async () => {
        const document = await parse(text);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const model = document.parseResult.value as any;
        const aliceRef = model.greetings[0].person;
        expect(aliceRef).toHaveProperty('$refText', 'Alice');
        const declarations = references.findDeclarations(aliceRef.$refNode);
        expect(declarations).toHaveLength(2);
        for (let i = 0; i < declarations.length; i++) {
            expect(declarations[i]).toHaveProperty('name', 'Alice');
            expect(declarations[i].$cstNode?.range.start.line).toBe(i * 2);
        }
    });

    test('Can find multiple declarations within different documents', async ()=> {
        const document1 = await parse('person Alice');
        const document2 = await parse(text);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const model = document2.parseResult.value as any;
        const aliceRef = model.greetings[0].person;
        expect(aliceRef).toHaveProperty('$refText', 'Alice');
        const declarations = references.findDeclarations(aliceRef.$refNode);
        expect(declarations).toHaveLength(3);
        // One declaration in document1, two in document2
        const doc1Decl = declarations.filter(d => AstUtils.getDocument(d).uri.toString() === document1.uri.toString());
        expect(doc1Decl).toHaveLength(1);
        const doc2Decl = declarations.filter(d => AstUtils.getDocument(d).uri.toString() === document2.uri.toString());
        expect(doc2Decl).toHaveLength(2);
    });

    test('Can find logical sibling declarations for own declaration', async () => {
        const nameProvider = languageService.references.NameProvider;
        const document = await parse(text);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const model = document.parseResult.value as any;
        const alice1 = model.persons[0];
        expect(alice1).toHaveProperty('name', 'Alice');
        const alice1Name = nameProvider.getNameNode(alice1);
        expect(alice1Name).toBeDefined();
        const declarations = references.findDeclarations(alice1Name!);
        expect(declarations).toHaveLength(2);
        for (let i = 0; i < declarations.length; i++) {
            expect(declarations[i]).toHaveProperty('name', 'Alice');
            expect(declarations[i].$cstNode?.range.start.line).toBe(i * 2);
        }
    });

    test('Can find all references and declarations for a multi reference element', async () => {
        const document = await parse(text);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const model = document.parseResult.value as any;
        const alice2 = model.persons[2];
        expect(alice2).toHaveProperty('name', 'Alice');
        const refs = references.findReferences(alice2, {
            includeDeclaration: true
        }).toArray().sort((a, b) => a.segment.offset - b.segment.offset);
        expect(refs).toHaveLength(3);
        for (let i = 0; i < refs.length; i++) {
            expect(refs[i].segment.range.start.line).toBe(i * 2);
            expect(text.substring(refs[i].segment.offset, refs[i].segment.end)).toBe('Alice');
        }
    });

    test('Restricts multi-reference declarations and usages to the requested document', async () => {
        const other = await parse('person Alice', { documentUri: 'file:///other.txt' });
        const local = await parse('person Alice\nhello Alice', { documentUri: 'file:///local.txt' });
        const [alice] = AstUtils.streamContents(local.parseResult.value).toArray();
        const locations = (documentUri?: URI) => references.findReferences(alice, { includeDeclaration: true, documentUri })
            .map(ref => [ref.sourceUri.toString(), ref.segment.range.start.line])
            .toArray();

        const declaration = [local.uri.toString(), 0];
        const usage = [local.uri.toString(), 1];
        const otherDeclaration = [other.uri.toString(), 0];
        expect(locations()).to.have.deep.members([declaration, usage, otherDeclaration]);
        expect(locations(local.uri)).to.have.deep.members([declaration, usage]);
        expect(locations(URI.parse(other.uri.toString()))).to.have.deep.members([otherDeclaration]);
    });

    test.each([
        ['before', ['use', 'hello']],
        ['after', ['hello', 'use']]
    ])('Renames all declarations with a single-target reference %s the multi-reference', async (_, keywords) => {
        const lines = ['person', 'person', ...keywords];
        const document = await parse(lines.map(line => `${line} Alice`).join('\n'));
        const uri = document.uri.toString();
        for (const line of lines.keys()) {
            const edit = await languageService.lsp.RenameProvider!.rename(document, {
                textDocument: { uri },
                position: { line, character: lines[line].length + 1 },
                newName: 'Bob'
            });
            expect(TextDocument.applyEdits(document.textDocument, edit!.changes![uri]))
                .toBe(lines.map(line => `${line} Bob`).join('\n'));
        }
    });

});
