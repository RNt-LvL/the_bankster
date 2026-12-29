import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const workflow = readFileSync(
  new URL("../.github/workflows/deploy-telegram-serverless.yml", import.meta.url),
  "utf8",
);

test("Telegram Serverless production publishing is manual and explicitly confirmed", () => {
  assert.match(workflow, /workflow_dispatch:/);
  assert.doesNotMatch(workflow, /^\s*push:/m);
  assert.match(workflow, /confirm_production_deploy:/);
  assert.match(workflow, /required:\s*true/);
  assert.match(workflow, /default:\s*"no"/);
  assert.match(
    workflow,
    /if:\s*github\.ref == 'refs\/heads\/migration\/telegram-serverless' && inputs\.confirm_production_deploy == 'yes'/,
  );
  assert.match(workflow, /TGCLOUD_TOKEN:\s*\$\{\{\s*secrets\.TGCLOUD_TOKEN\s*\}\}/);
});
