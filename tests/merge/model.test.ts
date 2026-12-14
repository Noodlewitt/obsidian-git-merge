import { describe, expect, it } from "vitest";
import {
    assembleDocument,
    countConflicts,
    decodeText,
    getResolutionText,
    parseDocument,
} from "../../src/merge/model";

const content =
    "intro\n<<<<<<< main\nmine\n=======\ntheirs\n>>>>>>> origin/main\nmiddle\n<<<<<<< main\na\n=======\nb\n>>>>>>> origin/main\nend\n";

describe("conflict document", () => {
    it("reassembles an untouched file exactly", () => {
        for (const text of [content, content.replace(/\n/g, "\r\n")]) {
            expect(assembleDocument(parseDocument(text), [])).toBe(text);
        }
    });

    it("applies resolutions and keeps unresolved conflicts", () => {
        const document = parseDocument(content);
        const result = assembleDocument(document, ["mine\n"]);
        expect(result).toContain("intro\nmine\nmiddle\n<<<<<<< main\na\n");
        expect(countConflicts(result)).toBe(1);
    });

    it("preserves CRLF line endings", () => {
        const document = parseDocument(content.replace(/\n/g, "\r\n"));
        expect(assembleDocument(document, ["x\n", "y\n"])).toBe(
            "intro\r\nx\r\nmiddle\r\ny\r\nend\r\n"
        );
    });

    it("does not join a hand edit to the following line", () => {
        const document = parseDocument(content);
        expect(assembleDocument(document, ["edited", ""])).toBe(
            "intro\nedited\nmiddle\nend\n"
        );
    });

    it("can combine both sides in either order", () => {
        const block = { ours: "a\n", theirs: "b\n" };
        expect(getResolutionText(block, "ours-theirs")).toBe("a\nb\n");
        expect(getResolutionText(block, "theirs-ours")).toBe("b\na\n");
    });

    it("recognizes binary content and keeps a byte order mark", () => {
        expect(decodeText(new Uint8Array([0, 1]))).toBeUndefined();
        expect(decodeText(new Uint8Array([0xff, 0xfe, 0x41]))).toBeUndefined();
        expect(decodeText(new Uint8Array([0xef, 0xbb, 0xbf, 0x61]))).toBe("﻿a");
    });
});
