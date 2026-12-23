import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { CONTACT_EMAIL, DELETE_SECTIONS, PRIVACY_SECTIONS, deletionMailto } from "./legal.ts";

const allText = (sections: typeof PRIVACY_SECTIONS) => sections.flatMap((s) => [s.heading, ...s.blocks.flat()]).join(" ");

describe("legal pages", () => {
  it("give the contact address on both pages", () => {
    assert.ok(allText(PRIVACY_SECTIONS).includes(CONTACT_EMAIL));
    assert.ok(allText(DELETE_SECTIONS).includes(CONTACT_EMAIL));
  });

  it("have no empty sections, headings or lines", () => {
    for (const section of [...PRIVACY_SECTIONS, ...DELETE_SECTIONS]) {
      assert.ok(section.heading.trim(), "heading");
      assert.ok(section.blocks.length > 0, section.heading);
      for (const line of section.blocks.flat()) assert.ok(line.trim(), section.heading);
    }
  });

  it("say what deletion removes and what it keeps", () => {
    const headings = DELETE_SECTIONS.map((s) => s.heading);
    assert.ok(headings.includes("What we delete"));
    assert.ok(headings.includes("What we keep"));
  });

  it("opens an email with the subject filled in", () => {
    assert.equal(deletionMailto(), "mailto:takalex@chemolex.co.ke?subject=Delete%20my%20Takalex%20account");
  });
});
