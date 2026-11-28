# GyanPod Firestore Security Specification

## 1. Data Invariants

1. **Private User Ownership (PII Isolation)**: Every `/users/{userId}` document contains private user email/profile information and is readable and writable exclusively by `request.auth.uid == userId`. Listing `/users` is strictly denied.
2. **Master Gate Enforcement**: Every `/users/{userId}/episodes/{episodeId}` document requires its parent `/users/{userId}` document to exist on create/update/delete, and `ownerId` must strictly equal both `userId` and `request.auth.uid`.
3. **Deterministic Cache Key Integrity**: `episodeId` must strictly match `contentHash` (64 lowercase hex characters) and is immutable after creation.
4. **Audio Chunk Parent Verification**: Every `/users/{userId}/episodes/{episodeId}/audioChunks/{chunkId}` document requires its parent episode document to exist with `ownerId == request.auth.uid` on write, is write-once immutable (`allow update: if false`), and has bounded chunk size (`<= 500,000` chars) and index (`0..119`).
5. **Verified Identity & Strict Timestamps**: All writes require `request.auth.token.email_verified == true`. `createdAt` must equal `request.time` on create and remain immutable on update; `updatedAt` must equal `request.time` on create and update.
6. **Zero-Trust List Queries**: `allow list` on episodes and audioChunks enforces `request.auth.uid == userId && resource.data.ownerId == request.auth.uid` directly without performing `get()`/`exists()` reads.

## 2. The "Dirty Dozen" Adversarial Payloads

| # | Attack Vector | Target Path | Adversarial Payload / Condition | Expected Result |
|---|--------------|-------------|---------------------------------|-----------------|
| 1 | Unauthenticated Read | `/users/u1/episodes/h1` | `auth = null` | `PERMISSION_DENIED` |
| 2 | Cross-User PII Theft | `/users/victimUid` | `auth.uid = "attackerUid"`, `GET` | `PERMISSION_DENIED` |
| 3 | Cross-User Episode Hijack | `/users/victimUid/episodes/{hash}` | `auth.uid = "attackerUid"`, `ownerId: "attackerUid"` | `PERMISSION_DENIED` |
| 4 | Unverified Email Write | `/users/u1` | `auth.uid = "u1"`, `email_verified: false` | `PERMISSION_DENIED` |
| 5 | Ghost / Shadow Field Injection | `/users/u1/episodes/{hash}` | Valid episode + `{ "isAdmin": true }` | `PERMISSION_DENIED` |
| 6 | Owner Spoofing in Data | `/users/u1/episodes/{hash}` | `auth.uid = "u1"`, `ownerId: "victimUid"` | `PERMISSION_DENIED` |
| 7 | Path ID Poisoning | `/users/u1/episodes/bad$id!../` | Invalid characters or >128 char ID | `PERMISSION_DENIED` |
| 8 | Client Timestamp Forgery | `/users/u1/episodes/{hash}` | `createdAt: Timestamp(2020-01-01)` instead of `request.time` | `PERMISSION_DENIED` |
| 9 | Immutable Field Tampering | `/users/u1/episodes/{hash}` | `UPDATE` modifying `ownerId`, `contentHash`, or `createdAt` | `PERMISSION_DENIED` |
| 10 | Value / Size Poisoning | `/users/u1/episodes/{hash}` | `topic` > 300 chars or `audioChunkCount: 9999` or `script: []` | `PERMISSION_DENIED` |
| 11 | Orphaned Audio Chunk Write | `/users/u1/episodes/{missingHash}/audioChunks/chunk_0` | Parent episode does not exist | `PERMISSION_DENIED` |
| 12 | Audio Chunk Mutation / Oversize | `/users/u1/episodes/{hash}/audioChunks/chunk_0` | `UPDATE` existing chunk or `data.size() > 500000` | `PERMISSION_DENIED` |
