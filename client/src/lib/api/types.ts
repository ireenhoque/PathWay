/** Types mirroring `docs/api.yaml` and the approved auth aliases. */

export type UserRole = "passenger" | "operator" | "admin";

export interface User {
  id: string;
  email: string;
  role: UserRole;
  displayName: string;
  phone: string | null;
  active: boolean;
  operatorId?: string | null;
}

export interface AuthUserResponse {
  user: User;
  /** Send as X-CSRF-Token on state-changing requests. */
  csrfToken: string;
}

export interface RegisterRequest {
  email: string;
  password: string;
  displayName: string;
  phone?: string;
}

export interface LoginRequest {
  email: string;
  password: string;
}

export interface ApiErrorBody {
  code: string;
  message: string;
  details?: Record<string, unknown> | null;
}

export interface ErrorEnvelope {
  error: ApiErrorBody;
}

/** Native Better Auth response from POST /api/v1/auth/sign-in/social. */
export interface SocialSignInResponse {
  redirect: boolean;
  url?: string;
  token?: string;
  user?: User;
}
