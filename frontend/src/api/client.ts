import { frontendEnv } from '../config/env.js';
import type {
  ApiErrorEnvelope,
  ApplicantDto,
  BlockchainTransactionDto,
  ExamResult,
  HealthResponse,
  LicenseDto,
  LoginResponse,
  PaginatedResponse,
  QualificationCycleDto,
  QualificationCycleType,
  UserDto,
  VerifyLicenseDto,
} from '../types/api.js';

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
  }
}

export function createIdempotencyKey(prefix = 'td'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export interface IdempotencyKeySlot {
  signature: string;
  key: string;
}

export function resolveOperationIdempotencyKey(
  slot: { current: IdempotencyKeySlot | null },
  prefix: string,
  signature: string
): string {
  if (slot.current && slot.current.signature === signature) {
    return slot.current.key;
  }
  const key = createIdempotencyKey(prefix);
  slot.current = { signature, key };
  return key;
}

let authTokenGetter: (() => string | null) | null = null;
let unauthorizedHandler: (() => void) | null = null;

export function configureApiClient(options: {
  getToken: () => string | null;
  onUnauthorized: () => void;
}): void {
  authTokenGetter = options.getToken;
  unauthorizedHandler = options.onUnauthorized;
}

async function requestJson<T>(
  path: string,
  options: RequestInit & { idempotencyKey?: string; skipAuthRedirect?: boolean } = {}
): Promise<T> {
  const { idempotencyKey, skipAuthRedirect, headers: extraHeaders, ...rest } = options;
  const headers = new Headers(extraHeaders);

  if (!headers.has('Content-Type') && rest.body !== undefined) {
    headers.set('Content-Type', 'application/json');
  }

  const token = authTokenGetter?.();
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  if (idempotencyKey) {
    headers.set('Idempotency-Key', idempotencyKey);
  }

  const response = await fetch(`${frontendEnv.apiBaseUrl}${path}`, {
    ...rest,
    headers,
  });

  if (response.status === 401 && !skipAuthRedirect) {
    unauthorizedHandler?.();
  }

  let payload: unknown = null;
  const text = await response.text();
  if (text.length > 0) {
    try {
      payload = JSON.parse(text) as unknown;
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    const errEnv = payload as Partial<ApiErrorEnvelope> | null;
    const code = errEnv?.error?.code ?? `HTTP_${response.status}`;
    const message = errEnv?.error?.message ?? (response.statusText || 'Request failed');
    throw new ApiClientError(response.status, code, message);
  }

  return payload as T;
}

export interface CycleMutationResponse {
  cycle: QualificationCycleDto;
  transaction: BlockchainTransactionDto;
  deduplicated: boolean;
}

export interface LicenseMutationResponse {
  license: LicenseDto;
  verifyUrl: string | null;
  transaction: BlockchainTransactionDto;
  deduplicated: boolean;
}

export const apiClient = {
  getHealth: () => requestJson<HealthResponse>('/health', { skipAuthRedirect: true }),

  login: (email: string, password: string) =>
    requestJson<LoginResponse>('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
      skipAuthRedirect: true,
    }),

  getMe: () => requestJson<UserDto>('/api/v1/auth/me'),

  listApplicants: (params?: { page?: number; limit?: number; search?: string }) => {
    const qs = new URLSearchParams();
    if (params?.page) qs.set('page', String(params.page));
    if (params?.limit) qs.set('limit', String(params.limit));
    if (params?.search) qs.set('search', params.search);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson<PaginatedResponse<ApplicantDto>>(`/api/v1/applicants${suffix}`);
  },

  createApplicant: (input: {
    nationalIdNumber: string;
    fullName: string;
    dateOfBirth: string;
    phoneNumber?: string | null;
    address?: string | null;
  }) =>
    requestJson<ApplicantDto>('/api/v1/applicants', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  listCycles: (params?: {
    page?: number;
    limit?: number;
    applicantId?: string;
    category?: number;
    status?: string;
  }) => {
    const qs = new URLSearchParams();
    if (params?.page) qs.set('page', String(params.page));
    if (params?.limit) qs.set('limit', String(params.limit));
    if (params?.applicantId) qs.set('applicantId', params.applicantId);
    if (params?.category) qs.set('category', String(params.category));
    if (params?.status) qs.set('status', params.status);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson<PaginatedResponse<QualificationCycleDto>>(`/api/v1/cycles${suffix}`);
  },

  startCycle: (
    input: {
      applicantId: string;
      category: number;
      cycleType: QualificationCycleType;
      priorLicenseId?: string | null;
    },
    idempotencyKey = createIdempotencyKey('cycle-start')
  ) =>
    requestJson<CycleMutationResponse>('/api/v1/cycles', {
      method: 'POST',
      body: JSON.stringify(input),
      idempotencyKey,
    }),

  cancelCycle: (
    cycleId: string,
    reason: string,
    idempotencyKey = createIdempotencyKey('cycle-cancel')
  ) =>
    requestJson<CycleMutationResponse>(`/api/v1/cycles/${cycleId}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
      idempotencyKey,
    }),

  recordTraining: (
    cycleId: string,
    idempotencyKey = createIdempotencyKey('cycle-train')
  ) =>
    requestJson<CycleMutationResponse>(`/api/v1/cycles/${cycleId}/training`, {
      method: 'POST',
      body: JSON.stringify({}),
      idempotencyKey,
    }),

  recordExam: (
    cycleId: string,
    result: Extract<ExamResult, 'PASSED' | 'FAILED'>,
    idempotencyKey = createIdempotencyKey('cycle-exam')
  ) =>
    requestJson<CycleMutationResponse>(`/api/v1/cycles/${cycleId}/exam`, {
      method: 'POST',
      body: JSON.stringify({ result }),
      idempotencyKey,
    }),

  listLicenses: (params?: {
    page?: number;
    limit?: number;
    applicantId?: string;
    category?: number;
    status?: string;
  }) => {
    const qs = new URLSearchParams();
    if (params?.page) qs.set('page', String(params.page));
    if (params?.limit) qs.set('limit', String(params.limit));
    if (params?.applicantId) qs.set('applicantId', params.applicantId);
    if (params?.category) qs.set('category', String(params.category));
    if (params?.status) qs.set('status', params.status);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson<PaginatedResponse<LicenseDto>>(`/api/v1/licenses${suffix}`);
  },

  getLicenseById: (id: string) => requestJson<LicenseDto>(`/api/v1/licenses/${id}`),

  issueLicense: (
    input: { cycleId: string; expiresAt: string; licenseNumber?: string; metadataHash?: string },
    idempotencyKey = createIdempotencyKey('lic-issue')
  ) =>
    requestJson<LicenseMutationResponse>('/api/v1/licenses', {
      method: 'POST',
      body: JSON.stringify(input),
      idempotencyKey,
    }),

  renewLicense: (
    licenseId: string,
    input: { expiresAt: string; cycleId?: string | null; licenseNumber?: string },
    idempotencyKey = createIdempotencyKey('lic-renew')
  ) =>
    requestJson<LicenseMutationResponse>(`/api/v1/licenses/${licenseId}/renew`, {
      method: 'POST',
      body: JSON.stringify(input),
      idempotencyKey,
    }),

  suspendLicense: (
    licenseId: string,
    reason?: string,
    idempotencyKey = createIdempotencyKey('lic-suspend')
  ) =>
    requestJson<LicenseMutationResponse>(`/api/v1/licenses/${licenseId}/suspend`, {
      method: 'POST',
      body: JSON.stringify(reason ? { reason } : {}),
      idempotencyKey,
    }),

  reinstateLicense: (
    licenseId: string,
    idempotencyKey = createIdempotencyKey('lic-reinstate')
  ) =>
    requestJson<LicenseMutationResponse>(`/api/v1/licenses/${licenseId}/reinstate`, {
      method: 'POST',
      body: JSON.stringify({}),
      idempotencyKey,
    }),

  revokeLicense: (
    licenseId: string,
    reason?: string,
    idempotencyKey = createIdempotencyKey('lic-revoke')
  ) =>
    requestJson<LicenseMutationResponse>(`/api/v1/licenses/${licenseId}/revoke`, {
      method: 'POST',
      body: JSON.stringify(reason ? { reason } : {}),
      idempotencyKey,
    }),

  verifyLicense: (licenseId: string) =>
    requestJson<VerifyLicenseDto>(`/api/v1/verify/${encodeURIComponent(licenseId)}`, {
      skipAuthRedirect: true,
    }),

  getTransactionById: (id: string) =>
    requestJson<BlockchainTransactionDto>(`/api/v1/transactions/${id}`),

  getTransactionByKey: (key: string) =>
    requestJson<BlockchainTransactionDto>(
      `/api/v1/transactions/by-key/${encodeURIComponent(key)}`
    ),
};
