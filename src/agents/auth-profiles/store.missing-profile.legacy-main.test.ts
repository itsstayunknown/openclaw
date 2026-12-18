import fs from "node:fs";
import path from "node:path";
import { afterEach, assert, beforeEach, describe, it, vi } from "vitest";
import { useAutoCleanupTempDirTracker } from "../../../test/helpers/temp-dir.js";
import { resetFileLockStateForTest } from "../../plugin-sdk/file-lock.js";
import { closeOpenClawAgentDatabasesForTest } from "../../state/openclaw-agent-db.js";
import {
  closeOpenClawStateDatabaseAsync,
  closeOpenClawStateDatabaseForTest,
} from "../../state/openclaw-state-db.js";
import { captureEnv, setTestEnvValue } from "../../test-utils/env.js";
import { createOAuthRefreshCredential } from "./credential-fixtures.test-support.js";
import { clearRuntimeAuthProfileStoreSnapshots } from "./runtime-snapshots.js";
import { findPersistedAuthProfileCredentialAsync, saveAuthProfileStore } from "./store-runtime.js";
import { withAuthProfileStoreAgentDir } from "./store.js";

const PRIMARY_ID = "openai:primary";
const MISSING_ID = "openai:missing";
const saveOptions = { filterExternalAuthProfiles: false, syncExternalCli: false };

function createStore(profileIds: string[]): Parameters<typeof saveAuthProfileStore>[0] {
  const expires = Date.now() + 30 * 60 * 1000;
  return {
    version: 1,
    profiles: Object.fromEntries(
      profileIds.map((id) => [
        id,
        createOAuthRefreshCredential({
          access: `${id}-access`,
          refresh: `${id}-refresh`,
          expires,
        }),
      ]),
    ),
  };
}

describe("missing-profile credential lookup (openclaw#226056)", () => {
  const env = captureEnv(["OPENCLAW_STATE_DIR", "OPENCLAW_AGENT_DIR"]);
  const tempDirs = useAutoCleanupTempDirTracker(afterEach);
  let rootDir: string;
  let mainAgentDir: string;
  let childAgentDir: string;

  beforeEach(() => {
    resetFileLockStateForTest();
    rootDir = tempDirs.make("missing-profile-owner-");
    mainAgentDir = path.join(rootDir, "agents", "main", "agent");
    childAgentDir = path.join(rootDir, "agents", "child", "agent");
    fs.mkdirSync(mainAgentDir, { recursive: true });
    fs.mkdirSync(childAgentDir, { recursive: true });
    setTestEnvValue("OPENCLAW_STATE_DIR", rootDir);
    setTestEnvValue("OPENCLAW_AGENT_DIR", mainAgentDir);
    clearRuntimeAuthProfileStoreSnapshots();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    clearRuntimeAuthProfileStoreSnapshots();
    closeOpenClawAgentDatabasesForTest();
    await closeOpenClawStateDatabaseAsync();
    closeOpenClawStateDatabaseForTest();
    resetFileLockStateForTest();
    env.restore();
  });

  it("treats a missing profile as not found inside a legacy-main agent-dir scope", async () => {
    // Fresh state dir: no auth.sharedStore machine state, so shared auth store
    // ownership is legacy-main and withAuthProfileStoreAgentDir deliberately does
    // not prepare a shared store for the scope.
    saveAuthProfileStore(createStore([PRIMARY_ID]), mainAgentDir, saveOptions);
    const credential = await withAuthProfileStoreAgentDir(childAgentDir, rootDir, () =>
      findPersistedAuthProfileCredentialAsync({ agentDir: childAgentDir, profileId: MISSING_ID }),
    );
    assert.equal(credential, undefined);
  });

  it("does not fall through to another agent's legacy store inside an inherited scope", async () => {
    // Ownership guardrail (openclaw#226056): PRIMARY_ID exists only in the
    // main legacy store. The child scope must stay scope-local; a
    // cross-owner fallback would return the main-store credential here.
    // Pre-fix code threw instead of deciding.
    saveAuthProfileStore(createStore([PRIMARY_ID]), mainAgentDir, saveOptions);
    const credential = await withAuthProfileStoreAgentDir(childAgentDir, rootDir, () =>
      findPersistedAuthProfileCredentialAsync({ agentDir: childAgentDir, profileId: PRIMARY_ID }),
    );
    assert.equal(credential, undefined);
  });

  it("keeps scope-local credential authority inside an inherited scope", async () => {
    // Positive control: a profile persisted in the scope's own store is
    // still found after the fix (no over-restriction).
    saveAuthProfileStore(createStore([PRIMARY_ID]), childAgentDir, saveOptions);
    const credential = await withAuthProfileStoreAgentDir(childAgentDir, rootDir, () =>
      findPersistedAuthProfileCredentialAsync({ agentDir: childAgentDir, profileId: PRIMARY_ID }),
    );
    assert.equal(credential?.provider, "openai");
  });

  it("keeps the shared-store fallback for unscoped agent-dir reads", async () => {
    saveAuthProfileStore(createStore([PRIMARY_ID]), mainAgentDir, saveOptions);
    const credential = await findPersistedAuthProfileCredentialAsync({
      agentDir: childAgentDir,
      profileId: PRIMARY_ID,
    });
    assert.equal(credential?.provider, "openai");
  });
});
