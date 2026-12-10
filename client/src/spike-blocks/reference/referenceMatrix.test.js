import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const matrixUrl = new URL("./v1/reference-matrix.json", import.meta.url);
const matrix = JSON.parse(await readFile(matrixUrl, "utf8"));
const OBSERVATION_STATUSES = new Set([
  "verified",
  "observed",
  "deviation",
  "missing-evidence",
]);
const SUPPORT_CLASSES = new Set(["hub-native", "host-assisted", "unsupported"]);

function assertEvidenceReferences(entries, evidenceById, scope) {
  for (const evidenceId of entries) {
    assert.ok(evidenceById.has(evidenceId), `${scope} references unknown evidence ${evidenceId}`);
  }
}

function validateBlock(block, evidenceById, scope) {
  assert.equal(typeof block.id, "string", `${scope} block id must be a string`);
  assert.ok(OBSERVATION_STATUSES.has(block.status), `${scope}/${block.id} has invalid status`);
  assert.ok(
    SUPPORT_CLASSES.has(block.supportClass),
    `${scope}/${block.id} has invalid support class`,
  );
  assertEvidenceReferences(block.evidenceIds, evidenceById, `${scope}/${block.id}`);
  assert.ok(Array.isArray(block.testIds), `${scope}/${block.id} must declare test IDs`);
  if (block.status === "verified") {
    assert.ok(block.evidenceIds.length > 0, `${scope}/${block.id} lacks verification evidence`);
    assert.ok(block.testIds.length > 0, `${scope}/${block.id} lacks verification tests`);
    for (const evidenceId of block.evidenceIds) {
      assert.equal(
        evidenceById.get(evidenceId).independentlyVerified,
        true,
        `${scope}/${block.id} uses evidence that was not independently verified`,
      );
    }
  }
}

test("SPIKE reference matrix is internally consistent", () => {
  assert.equal(matrix.schemaVersion, 1);
  assert.equal(typeof matrix.referenceVersion, "string");
  assert.ok(matrix.referenceVersion.length > 0);
  assert.ok(Array.isArray(matrix.evidence));
  assert.ok(Array.isArray(matrix.modes));
  assert.ok(Array.isArray(matrix.deviations));

  const evidenceById = new Map();
  for (const evidence of matrix.evidence) {
    assert.ok(!evidenceById.has(evidence.id), `duplicate evidence id ${evidence.id}`);
    assert.match(evidence.sha256, /^[a-f0-9]{64}$/);
    assert.ok(
      evidence.privatePath.startsWith("client/.spike-reference-artifacts/"),
      `${evidence.id} must point only to ignored private evidence`,
    );
    assert.equal(evidence.privatePath.includes(".."), false);
    evidenceById.set(evidence.id, evidence);
  }

  const modeIds = new Set();
  const modeOrders = new Set();
  for (const mode of matrix.modes) {
    assert.ok(!modeIds.has(mode.id), `duplicate mode id ${mode.id}`);
    assert.ok(!modeOrders.has(mode.order), `duplicate mode order ${mode.order}`);
    assert.ok(OBSERVATION_STATUSES.has(mode.status), `${mode.id} has invalid status`);
    assertEvidenceReferences(mode.evidenceIds, evidenceById, mode.id);
    assert.ok(Array.isArray(mode.categories), `${mode.id} categories must be an array`);
    modeIds.add(mode.id);
    modeOrders.add(mode.order);

    const categoryIds = new Set();
    const categoryOrders = new Set();
    for (const category of mode.categories) {
      const scope = `${mode.id}/${category.id}`;
      assert.ok(!categoryIds.has(category.id), `duplicate category id ${scope}`);
      assert.ok(!categoryOrders.has(category.order), `duplicate category order ${scope}`);
      assert.ok(OBSERVATION_STATUSES.has(category.status), `${scope} has invalid status`);
      assertEvidenceReferences(category.evidenceIds, evidenceById, scope);
      assert.ok(Array.isArray(category.blocks), `${scope} blocks must be an array`);
      categoryIds.add(category.id);
      categoryOrders.add(category.order);
      category.blocks.forEach((block) => validateBlock(block, evidenceById, scope));
    }
  }

  const deviationIds = new Set();
  for (const deviation of matrix.deviations) {
    assert.ok(!deviationIds.has(deviation.id), `duplicate deviation id ${deviation.id}`);
    assert.ok(["open", "accepted", "resolved"].includes(deviation.status));
    assert.ok(deviation.reason.length > 0, `${deviation.id} must explain the deviation`);
    assertEvidenceReferences(deviation.evidenceIds, evidenceById, deviation.id);
    deviationIds.add(deviation.id);
  }

  if (matrix.captureEnvironment.status !== "frozen") {
    assert.ok(
      matrix.deviations.some((deviation) => deviation.status === "open"),
      "an incomplete capture must retain an explicit open deviation",
    );
  }
});
