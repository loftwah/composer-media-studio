import test from "node:test";
import assert from "node:assert/strict";
import {studioResponseHeaders} from "../src/lib/response-headers.ts";
import {shareLibraryUrl} from "../src/lib/share-library.ts";

test("Share owns browsing and the handoff drops private inputs",()=>{
  const target = shareLibraryUrl(new URLSearchParams("media=all&kind=video&q=private&project=secret&next=evil"));
  assert.equal(target,"https://maestro.loftwah.com/share/library/studio?kind=video");
  assert.equal(shareLibraryUrl(new URLSearchParams("kind=other")),"https://maestro.loftwah.com/share/library/studio");
});
test("only the reader permits Maestro framing",()=>{
  for(const path of ["/studio","/","/api/assets/id/file","/share-source","/share-source/other"]){
    const {headers}=studioResponseHeaders(new Response("",{headers:{"cache-control":"private, no-store","content-type":"text/html"}}),path,{});
    if(path==="/share-source"){
      assert.equal(headers.get("x-frame-options"),null);
      assert.match(headers.get("content-security-policy"),/frame-ancestors https:\/\/maestro\.loftwah\.com https:\/\/composer\.loftwah\.com;/);
      assert.equal(headers.get("referrer-policy"),"no-referrer");
    }else{
      assert.equal(headers.get("x-frame-options"),"DENY");
      assert.match(headers.get("content-security-policy"),/frame-ancestors 'none'/);
    }
  }
});
