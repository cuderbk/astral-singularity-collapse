import fs from "node:fs";
import path from "node:path";
import process from "node:process";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const SANCTUARY_PATH = path.join(ROOT, "public", "assets", "sanctuary.glb");
const MAGE_PATH = path.join(ROOT, "public", "assets", "mage_astrolabe.glb");
const MIN_BYTES = 20 * 1024;

function parseGlb(filePath) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Missing GLB file: ${filePath}`);
  }
  const stat = fs.statSync(filePath);
  if (stat.size <= MIN_BYTES) {
    throw new Error(`GLB file too small (${stat.size} bytes <= ${MIN_BYTES}): ${filePath}`);
  }

  const buf = fs.readFileSync(filePath);
  if (buf.length < 20) {
    throw new Error(`Invalid GLB header (< 20 bytes): ${filePath}`);
  }

  const magic = buf.toString("ascii", 0, 4);
  if (magic !== "glTF") {
    throw new Error(`Invalid GLB magic "${magic}" in ${filePath}`);
  }
  const version = buf.readUInt32LE(4);
  if (version !== 2) {
    throw new Error(`Unsupported GLB version ${version} in ${filePath}`);
  }

  const chunkLength = buf.readUInt32LE(12);
  const chunkType = buf.readUInt32LE(16);
  if (chunkType !== 0x4e4f534a) {
    throw new Error(`First chunk is not JSON (0x${chunkType.toString(16)}) in ${filePath}`);
  }

  const jsonStr = buf.toString("utf8", 20, 20 + chunkLength);
  const gltf = JSON.parse(jsonStr);
  return { size: stat.size, gltf };
}

function assertNodes(gltf, expectedNames, label) {
  const actualNames = new Set((gltf.nodes ?? []).map((n) => n.name));
  const missing = expectedNames.filter((name) => !actualNames.has(name));
  if (missing.length > 0) {
    throw new Error(`${label} missing required nodes: ${missing.join(", ")}`);
  }
}

function main() {
  const sanctuary = parseGlb(SANCTUARY_PATH);
  const mage = parseGlb(MAGE_PATH);

  const expectedSanctuaryNodes = [
    "Sanctuary_Platform",
    ...Array.from({ length: 20 }, (_, i) => `Monolith_${String(i).padStart(2, "0")}`),
  ];
  assertNodes(sanctuary.gltf, expectedSanctuaryNodes, "sanctuary.glb");

  const expectedMageNodes = [
    "Mage_Root",
    "Mage_Body",
    "Mage_Hood",
    "Mage_CoreEye",
    "Mage_Pauldron_L",
    "Mage_Pauldron_R",
    "Mage_CollarRing",
    "Mage_FocusCrystal",
    ...Array.from({ length: 4 }, (_, i) => `Astrolabe_Ring_${i}`),
  ];
  assertNodes(mage.gltf, expectedMageNodes, "mage_astrolabe.glb");

  const sanctuaryMaterials = sanctuary.gltf.materials ?? [];
  const fullPbrMaterials = sanctuaryMaterials.filter((mat) => {
    const pbr = mat.pbrMetallicRoughness ?? {};
    return Boolean(
      mat.occlusionTexture &&
      pbr.metallicRoughnessTexture &&
      mat.normalTexture &&
      mat.emissiveTexture
    );
  });

  if (fullPbrMaterials.length === 0) {
    throw new Error(
      "sanctuary.glb has no material defining occlusionTexture, pbrMetallicRoughness.metallicRoughnessTexture, normalTexture, and emissiveTexture"
    );
  }

  const packedOrmMaterials = fullPbrMaterials.filter(
    (mat) => mat.occlusionTexture.index === mat.pbrMetallicRoughness.metallicRoughnessTexture.index
  );
  if (packedOrmMaterials.length === 0) {
    throw new Error(
      "sanctuary.glb has no packed ORM material (occlusionTexture.index === pbrMetallicRoughness.metallicRoughnessTexture.index)"
    );
  }

  const mageMaterials = mage.gltf.materials ?? [];
  const magePackedOrmMaterials = mageMaterials.filter((mat) => {
    const pbr = mat.pbrMetallicRoughness ?? {};
    return Boolean(
      mat.occlusionTexture &&
      pbr.metallicRoughnessTexture &&
      mat.occlusionTexture.index === pbr.metallicRoughnessTexture.index
    );
  });
  if (magePackedOrmMaterials.length === 0) {
    throw new Error(
      "mage_astrolabe.glb has no packed ORM material (occlusionTexture.index === pbrMetallicRoughness.metallicRoughnessTexture.index)"
    );
  }

  console.log("GLB Verification PASSED");
  console.log(
    `  sanctuary.glb: ${(sanctuary.size / 1024).toFixed(1)} KB, nodes=${sanctuary.gltf.nodes?.length ?? 0}, materials=${sanctuaryMaterials.length}, textures=${sanctuary.gltf.textures?.length ?? 0}`
  );
  console.log(
    `  sanctuary.glb full-PBR materials: ${fullPbrMaterials.map((m) => m.name).join(", ")}`
  );
  console.log(
    `  sanctuary.glb packed ORM (occlusionTexture.index === metallicRoughnessTexture.index): ${packedOrmMaterials.map((m) => m.name).join(", ")}`
  );
  console.log(
    `  mage_astrolabe.glb: ${(mage.size / 1024).toFixed(1)} KB, nodes=${mage.gltf.nodes?.length ?? 0}, materials=${mageMaterials.length}, textures=${mage.gltf.textures?.length ?? 0}`
  );
  console.log(
    `  mage_astrolabe.glb packed ORM (occlusionTexture.index === metallicRoughnessTexture.index): ${magePackedOrmMaterials.map((m) => m.name).join(", ")}`
  );
}

try {
  main();
} catch (err) {
  console.error("GLB Verification FAILED:", err.message);
  process.exit(1);
}
