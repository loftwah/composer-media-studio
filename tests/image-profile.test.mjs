import assert from "node:assert/strict";
import { test } from "node:test";
import { profileDraft, profileProblem, cardWindows } from "../src/frontend/image-profile.ts";
const source = { width: 2048, height: 1536, mime: "image/png", url: "blob:private", bytes: 12345, sha256: "a".repeat(64) };
test("local card drafts bind the chosen role and exact file without a published profile or source URL", () => {
  for (const [layout,slot] of Object.entries(cardWindows)) {
    const draft = profileDraft(source, "Penguin", "Test", layout, 10, 80, true);
    assert.deepEqual(draft.profile, { id: "", revision: "" });
    assert.equal(draft.crops[slot.role].x, 10);
    assert.equal(draft.crops[slot.role].y, 80);
    assert.deepEqual(Object.keys(draft.assets), [slot.role]);
    assert.deepEqual(draft.assets[slot.role], { path: "art-aaaaaaaaaaaa.png", sha256: source.sha256, included: false });
    assert.ok(!JSON.stringify(draft).includes(source.url));
  }
});
test("card preparation refuses oversize sources and unsupported copy without modifying the source", () => {
  assert.ok(profileProblem({...source,width:4001,height:4000},"Test",""));
  assert.ok(profileProblem({...source,bytes:10485761},"Test",""));
  assert.ok(profileProblem(source,"   ",""));
  assert.ok(profileProblem(source,"🧊",""));
  assert.equal(profileProblem(source,"Renée","Test"),"");
});
