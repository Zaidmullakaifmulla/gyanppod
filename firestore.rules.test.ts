/**
 * Phase 0 Payload-First Security Test Specification for GyanPod Firestore Rules.
 * Verifies all "Dirty Dozen" adversarial payloads are rejected with PERMISSION_DENIED.
 *
 * Run against the Firebase Emulator Suite with @firebase/rules-unit-testing when available.
 */

export interface SecurityTestCase {
  id: number;
  name: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  auth: { uid: string; email_verified: boolean } | null;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

const VALID_HASH = 'a'.repeat(64);
const MISSING_HASH = 'b'.repeat(64);

export const DIRTY_DOZEN_SECURITY_TESTS: SecurityTestCase[] = [
  {
    id: 1,
    name: 'Unauthenticated read of episode',
    operation: 'get',
    path: `/users/u1/episodes/${VALID_HASH}`,
    auth: null,
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Cross-user PII profile read',
    operation: 'get',
    path: '/users/victimUid',
    auth: { uid: 'attackerUid', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Cross-user episode creation under victim path',
    operation: 'create',
    path: `/users/victimUid/episodes/${VALID_HASH}`,
    auth: { uid: 'attackerUid', email_verified: true },
    payload: { ownerId: 'attackerUid', contentHash: VALID_HASH },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Unverified email user attempting profile write',
    operation: 'create',
    path: '/users/u1',
    auth: { uid: 'u1', email_verified: false },
    payload: { uid: 'u1', displayName: 'Test', email: 'test@example.com', photoURL: '' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Shadow / ghost field injection on episode create',
    operation: 'create',
    path: `/users/u1/episodes/${VALID_HASH}`,
    auth: { uid: 'u1', email_verified: true },
    payload: { ownerId: 'u1', contentHash: VALID_HASH, isAdmin: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Owner ID spoofing inside own subcollection',
    operation: 'create',
    path: `/users/u1/episodes/${VALID_HASH}`,
    auth: { uid: 'u1', email_verified: true },
    payload: { ownerId: 'victimUid', contentHash: VALID_HASH },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Path variable ID poisoning',
    operation: 'create',
    path: '/users/u1/episodes/invalid$hash!id',
    auth: { uid: 'u1', email_verified: true },
    payload: { ownerId: 'u1', contentHash: 'invalid$hash!id' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Client-forged createdAt timestamp',
    operation: 'create',
    path: `/users/u1/episodes/${VALID_HASH}`,
    auth: { uid: 'u1', email_verified: true },
    payload: { ownerId: 'u1', contentHash: VALID_HASH, createdAt: '2020-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Immutable contentHash tampering on update',
    operation: 'update',
    path: `/users/u1/episodes/${VALID_HASH}`,
    auth: { uid: 'u1', email_verified: true },
    payload: { contentHash: MISSING_HASH },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Value / boundary poisoning with oversized topic or empty script',
    operation: 'create',
    path: `/users/u1/episodes/${VALID_HASH}`,
    auth: { uid: 'u1', email_verified: true },
    payload: { ownerId: 'u1', contentHash: VALID_HASH, topic: 'x'.repeat(500), script: [] },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Orphaned audioChunk write when parent episode does not exist',
    operation: 'create',
    path: `/users/u1/episodes/${MISSING_HASH}/audioChunks/chunk_0`,
    auth: { uid: 'u1', email_verified: true },
    payload: { ownerId: 'u1', episodeId: MISSING_HASH, chunkIndex: 0, data: 'AAAA' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Immutable audioChunk update attempt',
    operation: 'update',
    path: `/users/u1/episodes/${VALID_HASH}/audioChunks/chunk_0`,
    auth: { uid: 'u1', email_verified: true },
    payload: { data: 'BBBB' },
    expected: 'PERMISSION_DENIED',
  },
];
