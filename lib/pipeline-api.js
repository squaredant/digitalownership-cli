import { fingerprintFile } from "./fingerprint.js";

const DEFAULT_API_URL = "https://digitalownership.squaredant.com/api/credit/api/v1";

function apiUrl(value) {
  const raw = value || process.env.DIGITALOWNERSHIP_PIPELINE_API_URL || DEFAULT_API_URL;
  try {
    return new URL(raw.endsWith("/") ? raw : `${raw}/`);
  } catch {
    throw new Error("DIGITALOWNERSHIP_PIPELINE_API_URL must be an absolute URL.");
  }
}

function v2ApiUrl(value) {
  const endpoint = apiUrl(value);
  if (!/\/api\/v1\/?$/.test(endpoint.pathname)) {
    throw new Error("DIGITALOWNERSHIP_PIPELINE_API_URL must end in /api/v1 to use the V2 registration API.");
  }
  endpoint.pathname = endpoint.pathname.replace(/\/api\/v1\/?$/, "/api/v2/");
  return endpoint;
}

async function request(path, { method = "GET", token, body, url } = {}) {
  const endpoint = new URL(path.replace(/^\//, ""), apiUrl(url));
  const response = await fetch(endpoint, {
    method,
    headers: {
      Accept: "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Pipeline API returned HTTP ${response.status}.`);
  return data;
}

async function v2Request(path, { method = "GET", token, body, url } = {}) {
  const endpoint = new URL(path.replace(/^\//, ""), v2ApiUrl(url));
  const response = await fetch(endpoint, {
    method,
    headers: {
      Accept: "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `V2 pipeline API returned HTTP ${response.status}.`);
  return data;
}

export async function issueAccessToken({ credential = process.env.DIGITALOWNERSHIP_PIPELINE_CREDENTIAL, url } = {}) {
  if (!credential) throw new Error("Set DIGITALOWNERSHIP_PIPELINE_CREDENTIAL in a protected local or CI secret store.");
  return request("tokens", { method: "POST", token: credential, url });
}

export async function getBalance({ token = process.env.DIGITALOWNERSHIP_PIPELINE_TOKEN, url } = {}) {
  if (!token) throw new Error("Set DIGITALOWNERSHIP_PIPELINE_TOKEN to a current five-minute access token.");
  return request("balance", { token, url });
}

export async function getV2Preflight({ token, url }) {
  return v2Request("preflight", { token, url });
}

export async function getAccount({ token = process.env.DIGITALOWNERSHIP_PIPELINE_TOKEN, url } = {}) {
  if (!token) throw new Error("Set DIGITALOWNERSHIP_PIPELINE_TOKEN to a current five-minute access token.");
  return request("account", { token, url });
}

function registrationPayload(fingerprint, approvalMode) {
  // A required browser approval expires after five minutes. Keep retries in
  // the same window idempotent, but allow a later retry to request a new
  // approval rather than returning the permanently expired earlier request.
  const approvalWindow = approvalMode === "required" ? `-${Math.floor(Date.now() / (5 * 60 * 1000))}` : "";
  const payload = {
    sourceHash: fingerprint.documentFingerprint,
    hashScope: fingerprint.hashScope,
    registryAddress: process.env.DIGITALOWNERSHIP_REGISTRY_ADDRESS,
    chainId: process.env.DIGITALOWNERSHIP_CHAIN_ID,
    approvalMode,
    immediateExecutionAcknowledged: true,
    // A deliberate approval-mode change must not be mistaken for an earlier submission.
    idempotencyKey: `cli-${approvalMode}-${fingerprint.documentFingerprint.slice(0, 32)}${approvalWindow}`,
    // Filenames can contain personal, project, or patient-related information.
    // Do not send a local path or filename to the registration service by default.
    clientReference: "",
  };
  if (!payload.registryAddress || !payload.chainId) {
    throw new Error("Set DIGITALOWNERSHIP_REGISTRY_ADDRESS and DIGITALOWNERSHIP_CHAIN_ID.");
  }
  return payload;
}

export async function registerFile(path, { token = process.env.DIGITALOWNERSHIP_PIPELINE_TOKEN, approvalMode, dryRun = false, url } = {}) {
  if (!token) throw new Error("Set DIGITALOWNERSHIP_PIPELINE_TOKEN to a current five-minute access token.");
  if (approvalMode !== "none") throw new Error("Direct registration requires --approval none. Use requestApprovalFile for --approval required.");
  const fingerprint = await fingerprintFile(path);
  const payload = registrationPayload(fingerprint, approvalMode);
  const response = await request(dryRun ? "registrations/dry-run" : "registrations", {
    method: "POST",
    token,
    body: payload,
    url,
  });
  return { fingerprint, response };
}

export async function requestApprovalFile(path, { token = process.env.DIGITALOWNERSHIP_PIPELINE_TOKEN, url } = {}) {
  if (!token) throw new Error("Set DIGITALOWNERSHIP_PIPELINE_TOKEN to a current five-minute access token.");
  const fingerprint = await fingerprintFile(path);
  const response = await request("approvals", {
    method: "POST",
    token,
    body: registrationPayload(fingerprint, "required"),
    url,
  });
  return { fingerprint, response };
}

export async function getApproval(approvalId, { token = process.env.DIGITALOWNERSHIP_PIPELINE_TOKEN, url } = {}) {
  if (!token) throw new Error("Set DIGITALOWNERSHIP_PIPELINE_TOKEN to a current five-minute access token.");
  return request(`approvals/${encodeURIComponent(approvalId)}`, { token, url });
}

export async function waitForApproval(approvalId, { token, url, timeoutMs = 5 * 60_000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let activeToken = token || process.env.DIGITALOWNERSHIP_PIPELINE_TOKEN;
  while (true) {
    let response;
    try {
      response = await getApproval(approvalId, { token: activeToken, url });
    } catch (error) {
      if (!/invalid or expired/i.test(error.message) || !process.env.DIGITALOWNERSHIP_PIPELINE_CREDENTIAL) throw error;
      activeToken = (await issueAccessToken({ url })).accessToken;
      continue;
    }
    const approval = response.approval;
    if (["approved", "expired", "rejected"].includes(approval?.status)) return approval;
    if (Date.now() >= deadline) throw new Error(`Approval ${approvalId} is still pending. Open the approval URL, approve it, then check the request again.`);
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
}

export async function getRegistration(requestId, { token = process.env.DIGITALOWNERSHIP_PIPELINE_TOKEN, url } = {}) {
  if (!token) throw new Error("Set DIGITALOWNERSHIP_PIPELINE_TOKEN to a current five-minute access token.");
  return request(`registrations/${encodeURIComponent(requestId)}`, { token, url });
}

export async function waitForRegistration(requestId, { token, url, timeoutMs = 60_000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let activeToken = token || process.env.DIGITALOWNERSHIP_PIPELINE_TOKEN;
  while (true) {
    let response;
    try {
      response = await getRegistration(requestId, { token: activeToken, url });
    } catch (error) {
      if (!/invalid or expired/i.test(error.message) || !process.env.DIGITALOWNERSHIP_PIPELINE_CREDENTIAL) throw error;
      activeToken = (await issueAccessToken({ url })).accessToken;
      continue;
    }
    const registration = response.registration;
    if (["completed", "failed"].includes(registration?.status)) return registration;
    if (Date.now() >= deadline) throw new Error(`Registration request ${requestId} is still ${registration?.status || "pending"}. Check its status later.`);
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
}

export async function submitV2Registration({ fingerprint, intent, approvalMode = "none", approvalSignature = "", approvalDeviceAddress = "" }, { token = process.env.DIGITALOWNERSHIP_PIPELINE_TOKEN, url } = {}) {
  if (!token) throw new Error("Set DIGITALOWNERSHIP_PIPELINE_TOKEN to a current five-minute access token.");
  if (!new Set(["none", "required"]).has(approvalMode)) throw new Error("V2 approval mode must be 'none' or 'required'.");
  if (approvalMode === "required" && (!approvalSignature || !approvalDeviceAddress)) throw new Error("An account-approved V2 registration needs an approval signature from a separate approval device.");
  const request = intent?.request;
  if (!fingerprint?.documentFingerprint || !request || !intent?.deviceSignature) throw new Error("A local V2 fingerprint and signed registration intent are required.");
  return v2Request("registrations", {
    method: "POST",
    token,
    url,
    body: {
      sourceHash: fingerprint.documentFingerprint,
      hashScope: fingerprint.hashScope,
      registryAddress: process.env.DIGITALOWNERSHIP_V2_REGISTRY_ADDRESS,
      directoryAddress: process.env.DIGITALOWNERSHIP_V2_ACCOUNT_KEY_DIRECTORY_ADDRESS,
      chainId: process.env.DIGITALOWNERSHIP_V2_CHAIN_ID,
      request,
      deviceSignature: intent.deviceSignature,
      approvalMode,
      approvalSignature,
      approvalDeviceAddress,
      idempotencyKey: `v2-${request.deviceAddress.toLowerCase()}-${request.nonce}-${fingerprint.documentFingerprint.slice(0, 32)}`,
    },
  });
}

export async function requestV2AccountApproval({ fingerprint, intent }, { token = process.env.DIGITALOWNERSHIP_PIPELINE_TOKEN, url } = {}) {
  if (!token) throw new Error("Set DIGITALOWNERSHIP_PIPELINE_TOKEN to a current five-minute access token.");
  if (!fingerprint?.documentFingerprint || !intent?.request || !intent?.deviceSignature) throw new Error("A local V2 fingerprint and signed Pipeline request are required.");
  const request = intent.request;
  return v2Request("registration-approvals", { method: "POST", token, url, body: {
    sourceHash: fingerprint.documentFingerprint, hashScope: fingerprint.hashScope,
    registryAddress: process.env.DIGITALOWNERSHIP_V2_REGISTRY_ADDRESS,
    directoryAddress: process.env.DIGITALOWNERSHIP_V2_ACCOUNT_KEY_DIRECTORY_ADDRESS,
    chainId: process.env.DIGITALOWNERSHIP_V2_CHAIN_ID,
    request, deviceSignature: intent.deviceSignature, approvalMode: "required",
    idempotencyKey: `v2-review-${request.deviceAddress.toLowerCase()}-${request.nonce}-${fingerprint.documentFingerprint.slice(0, 32)}`,
  }});
}

export async function submitV2DeviceAddition({ request, authorizingDeviceSignature, newDevicePossessionSignature }, { token = process.env.DIGITALOWNERSHIP_PIPELINE_TOKEN, url } = {}) {
  if (!token) throw new Error("Set DIGITALOWNERSHIP_PIPELINE_TOKEN to a current five-minute access token.");
  if (!request || !authorizingDeviceSignature || !newDevicePossessionSignature) throw new Error("A fully approved V2 device-addition request is required.");
  return v2Request("devices/add", {
    method: "POST", token, url,
    body: { request, authorizingDeviceSignature, newDevicePossessionSignature },
  });
}

export async function submitV2DeviceRevocation({ request, authorizingDeviceSignature }, { token = process.env.DIGITALOWNERSHIP_PIPELINE_TOKEN, url } = {}) {
  if (!token) throw new Error("Set DIGITALOWNERSHIP_PIPELINE_TOKEN to a current five-minute access token.");
  if (!request || !authorizingDeviceSignature) throw new Error("A signed V2 device-revocation request is required.");
  return v2Request("devices/revoke", {
    method: "POST", token, url,
    body: { request, authorizingDeviceSignature },
  });
}

export async function getV2Registration(requestId, { token = process.env.DIGITALOWNERSHIP_PIPELINE_TOKEN, url } = {}) {
  if (!token) throw new Error("Set DIGITALOWNERSHIP_PIPELINE_TOKEN to a current five-minute access token.");
  return v2Request(`registrations/${encodeURIComponent(requestId)}`, { token, url });
}

export async function waitForV2Registration(requestId, { token, url, timeoutMs = 120_000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let activeToken = token || process.env.DIGITALOWNERSHIP_PIPELINE_TOKEN;
  while (true) {
    try {
      const response = await getV2Registration(requestId, { token: activeToken, url });
      const registration = response.registration;
      if (["completed", "failed"].includes(registration?.status)) return registration;
    } catch (error) {
      if (!/invalid or expired/i.test(error.message) || !process.env.DIGITALOWNERSHIP_PIPELINE_CREDENTIAL) throw error;
      activeToken = (await issueAccessToken({ url })).accessToken;
      continue;
    }
    if (Date.now() >= deadline) throw new Error(`V2 registration request ${requestId} is still pending. Check its status later.`);
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
}
