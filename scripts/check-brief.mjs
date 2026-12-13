const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
import worker from '../src/worker.mjs';
import { setup, addAsset, PNG_1x1 } from '../tests/harness.mjs';
import { createSession } from '../src/lib/auth.mjs';
import { changeBrief } from '../src/lib/project-brief.mjs';
import { projectWork } from '../src/lib/project-work.mjs';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  for (const width of [390, 1366, 768]) {
    const { env, project } = await setup(),
      cookie = 'studio_session=' + (await createSession(env));
    await env.DB.prepare(
      "INSERT INTO projects(id,name,slug,creative_direction,visibility,defaults_json,created_at,updated_at) VALUES('prj_other','Other studio','other','','private','{}',1,1)",
    ).run();
    await changeBrief(
      env,
      { id: 'prj_other' },
      {
        action: 'save',
        expectedRevision: 0,
        brief: { goal: 'Private goal', criteria: 'Check the labels', avoid: 'No publishing' },
        reason: 'Private context',
      },
      false,
    );
    await addAsset(env, project, { id: 'asset_demo', kind: 'image' });
    await env.DB.prepare(
      "INSERT INTO publications(id,project_id,asset_id,slug,title,description,asset_revision,created_at,listed) VALUES('pub_existing',?1,'asset_demo','page-existing','Existing','',1,1,1)",
    )
      .bind(project.id)
      .run();
    await env.MEDIA.put('k-asset_demo', PNG_1x1);
    await env.DB.prepare("UPDATE assets SET mime='image/png',bytes=?1 WHERE id='asset_demo'")
      .bind(PNG_1x1.length)
      .run();
    const p = await browser.newPage({
      viewport: { width, height: 960 },
      reducedMotion: 'reduce',
      colorScheme: width === 390 ? 'dark' : 'light',
    });
    p.setDefaultTimeout(3500);
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    await p.route('**/*', async (r) => {
      const q = r.request(),
        url = new URL(q.url()),
        path = url.pathname;
      if (url.host !== 'studio.test') return r.abort();
      if (fs.existsSync('public' + path) && fs.statSync('public' + path).isFile())
        return r.fulfill({ path: 'public' + path });
      const res = await worker.fetch(
        new Request(q.url(), {
          method: q.method(),
          headers: {
            cookie,
            origin: url.origin,
            'content-type': q.headers()['content-type'] || 'application/json',
          },
          body: q.postDataBuffer(),
        }),
        env,
      );
      if (res.status >= 400) console.log(res.status, path, (await res.clone().text()).slice(0, 150));
      await r.fulfill({
        status: res.status,
        headers: Object.fromEntries(res.headers),
        body: Buffer.from(await res.arrayBuffer()),
      });
    });
    const shot = async (name) => {
      await p.locator('.brief-sheet').evaluate((el) => el.scrollIntoView());
      const w = await p.evaluate(() => document.documentElement.scrollWidth);
      console.log(width, name, w);
      assert.equal(w, width);
    };
    try {
      const base = 'https://studio.test/studio#/p/' + project.id + '/';
      const text = (t) => p.getByText(t, { exact: true }),
        label = (t) => p.getByLabel(t, { exact: true });
      await p.goto(base + 'work');
      await text('Write brief').press('Enter');
      await label('What should change?').fill('Let editors pick up a project without searching chat.');
      await p.getByRole('textbox', { name: 'Who is it for?' }).fill('Studio editors');
      await label('What needs to ship?').fill('Test access\nReview handoff');
      await label('How will we know it works?').fill('A reviewer can open the exact revision.');
      await label('Why this direction?').fill('Private reason');
      await text('Save brief').click();
      await text('Plan deliverables').click();
      await p.getByRole('combobox', { name: 'Assign to' }).first().selectOption('agent');
      await label('Due').first().fill('2027-01-31');
      await p.getByRole('combobox', { name: 'Open in' }).first().selectOption('settings');
      await shot('plan');
      await text('Save 2 tasks').click();
      await text('Review handoff').first().waitFor();
      const { items, direction } = await projectWork(env, project, null, true);
      assert.equal(items.length, 1);
      assert.equal(items[0].title, 'Test access');
      const file = await text('Download private brief').getAttribute('href');
      assert(!decodeURIComponent(file).includes('Private reason'));
      await p.goto(base + 'settings');
      await p.getByText(/Project brief · Let editors/).click();
      await text('Open brief and tasks →').click();
      await changeBrief(
        env,
        project,
        {
          action: 'propose',
          expectedRevision: 1,
          brief: { ...direction.current.brief, audience: 'Editors and reviewers' },
          reason: 'Reviewers also need the project goal.',
        },
        true,
      );
      await p.goto('https://studio.test/studio#/');
      await p.getByText('Review proposed brief').click();
      await text('Agent proposal').waitFor();
      await shot('proposal');
      await label('Reason for your decision').fill('Both roles need the same context');
      await text('Adopt brief').click();
      await text('Project brief · 3').waitFor();
      await p.reload();
      await text('Brief history').click();
      await p.getByText(/3 · Adopted/).waitFor();
      await shot('history');
      await text('Reuse a brief').click();
      await p.locator('.brief-sheet input[type=file]').setInputFiles({
        name: 'brief.json',
        mimeType: 'application/json',
        buffer: Buffer.from(decodeURIComponent(file.split(',')[1])),
      });
      assert.equal(await p.getByRole('textbox', { name: 'Who is it for?' }).inputValue(), 'Studio editors');
      await text('Cancel brief edit').click();
      await p.goto(base + 'work/' + items[0].id);
      await p.getByText(/The brief has changed/).waitFor();
      await text('Compare brief 1 with 3').click();
      await p.locator('del').filter({ hasText: 'Studio editors' }).waitFor();
      await text('Keep a lesson from this task').click();
      await label('What should carry forward?').fill('Keep the revision visible');
      await text('Add to draft criteria').click();
      await text('Reuse preferences from another studio').click();
      await p.getByRole('combobox', { name: 'Source studio' }).selectOption('prj_other');
      await text('Append exclusions').click();
      assert.match(await p.locator('#brief-criteria').inputValue(), /Keep the revision visible/);
      assert.equal(await p.locator('#brief-avoid').inputValue(), 'No publishing');
      assert.equal(await p.locator('#brief-goal').inputValue(), direction.current.brief.goal);
      await text('Save brief').click();
      await text('Project brief · 4').waitFor();
      await p.goto(base + 'publish');
      await p.getByRole('combobox', { name: 'Published page' }).selectOption('pub_existing');
      await label('Private label').fill('Main profile');
      await text('Prepare link').click();
      await text('Website embed').click();
      const embed = await label('Embed for Main profile').inputValue();
      assert.match(embed, /page-existing\?via=via_/);
      assert(!embed.includes('Main profile'));
      const href = embed.match(/href="([^"]+)"/)[1];
      await worker.fetch(new Request(href), env);
      await text('Refresh counts').click();
      await p.getByText(/1 requests? over 7 days/).click();
      await p.locator('.release-links').evaluate((el) => el.scrollIntoView({ block: 'center' }));
      if (process.env.STUDIO_BROWSER_EVIDENCE)
        await p.screenshot({ path: process.env.STUDIO_BROWSER_EVIDENCE + '/' + width + 'release.jpg' });
      assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), width);
      await text('Draft follow-up').click();
      assert.equal(await label('Next action').inputValue(), 'Review Main profile');
      assert.equal(
        await p.getByRole('combobox', { name: 'Linked work' }).inputValue(),
        'page:pub_existing',
      );
      await text('Save task').click();
      await text('Saved revision 1 in Test studio.').waitFor();
      await p.goto(base + 'publish');
      await text('Stop counting').click();
      await text('Confirm stop').click();
      await p.getByText(/Counting stopped. The public/).waitFor();
      assert.deepEqual(errors, []);
      console.log('PASS', width);
    } catch (e) {
      console.log((await p.locator('body').innerText()).slice(0, 850));
      throw e;
    }
    await p.close();
  }
} finally {
  await browser.close();
}
