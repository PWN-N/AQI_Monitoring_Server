import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

test("frontend source exposes the requested role controls", () => {
    const appSource = fs.readFileSync(path.join(__dirname, "../src/App.jsx"), "utf8");
    const userSource = fs.readFileSync(path.join(__dirname, "../src/userManagement.jsx"), "utf8");
    const siteSource = fs.readFileSync(path.join(__dirname, "../src/siteManagement.jsx"), "utf8");
    const cssSource = fs.readFileSync(path.join(__dirname, "../src/App.css"), "utf8");

    assert.match(userSource, /device-assignment/);
    assert.match(userSource, /Unassigned/);
    assert.match(userSource, /value="operator"/);
    assert.match(appSource, /user\.role === "admin"/);
    assert.match(appSource, /user\.site_ids/);
    assert.match(appSource, /activePage === "users" && user\.role === "admin"/);
    assert.match(appSource, /canManageSubmissions &&/);
    assert.match(appSource, /canExportCSV &&/);
    assert.match(appSource, /admin-site-switcher/);
    assert.match(appSource, /activeSites\.map/);
    assert.match(siteSource, /Register new site/);
    assert.match(siteSource, /SITE NAME/);
    assert.match(siteSource, /SITE ID/);
    assert.match(siteSource, /DEVICE IDs/);
    assert.doesNotMatch(siteSource, /DEVICE COUNT/);
    assert.match(siteSource, /No devices registered/);
    assert.doesNotMatch(siteSource, /copyIdentifier|copy-id-button/);
    assert.match(siteSource, /method: "DELETE"/);
    assert.match(siteSource, /Permanently delete this site\?/);
    assert.match(siteSource, /This action cannot be undone/);
    assert.doesNotMatch(siteSource, /Archive site|Deactivate|Activate|Archived/);
    assert.match(cssSource, /\.button-danger/);
    assert.match(cssSource, /background: var\(--white\)/);
    assert.match(siteSource, /className="site-actions"/);
    assert.doesNotMatch(siteSource, /site-actions-menu|site-action-more/);
    assert.match(siteSource, /Delete Site/);
    assert.match(cssSource, /\.site-row-actions\s*\{[\s\S]*?width: 390px/);
    assert.match(siteSource, /CIDCO API Configuration \(Optional\)/);
    assert.match(siteSource, /const hasCredentialInput = isCidco && Boolean\(/);
    assert.match(siteSource, /hasCredentialInput &&/);
    assert.match(siteSource, /form\.cidco_api_key\.trim\(\) &&\s*form\.cidco_api_url\.trim\(\) &&\s*form\.public_site_id\.trim\(\)/);
    assert.match(siteSource, /You can leave all three blank and configure them later\./);
    assert.match(siteSource, /The site was created, but CIDCO credentials were not saved/);
    assert.doesNotMatch(appSource, /handleSiteStatusChanged|onStatusChanged/);
});
