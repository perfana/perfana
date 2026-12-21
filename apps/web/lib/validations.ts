import { z } from 'zod'

// Authentication schemas
export const signInSchema = z.object({
  email: z.string().email('Invalid email address'),
  password: z.string().min(1, 'Password is required'),
})

export const signUpSchema = z.object({
  email: z.string().email('Invalid email address'),
  password: z.string().min(6, 'Password must be at least 6 characters'),
  firstName: z.string().optional(),
  lastName: z.string().optional(),
})

// API Keys schemas
export const createApiKeySchema = z.object({
  description: z.string().min(1, 'Description is required').max(255, 'Description must be less than 255 characters'),
  ttl: z.string().min(1, 'Time to live is required'),
  organizationId: z.string().uuid('Invalid organization ID').optional(),
  /** Adds the `comments:write` role: the key may post and edit its own test-run comments (an AI agent through MCP). */
  commentsWrite: z.boolean().optional(),
})

// Grafana Instance schemas
export const createGrafanaInstanceSchema = z.object({
  label: z.string().min(1, 'Label is required').max(255, 'Label must be less than 255 characters'),
  clientUrl: z.string().url('Invalid URL format'),
  serverUrl: z.string().url('Invalid URL format').optional().or(z.literal('')),
  orgId: z.string().min(1, 'Organization ID is required').max(50, 'Organization ID must be less than 50 characters'),
  apiKey: z.string().optional(),
  // Edit only: remove the stored API key. A blank apiKey means "keep it", so without this
  // flag an instance could never be moved from a token to basic auth from the UI.
  clearApiKey: z.boolean().optional(),
  username: z.string().max(255, 'Username must be less than 255 characters').optional(),
  password: z.string().optional(),
  snapshotInstance: z.boolean().optional(),
  useProxy: z.boolean().optional(),
  // Deliberately no "one credential is required" refine. The edit dialog sends a blank
  // apiKey/password to mean "keep the stored one", so a schema that cannot tell create
  // from edit would block every edit of a basic-auth instance. (There used to be a refine
  // here whose body was `return true`, enforcing nothing.)
  //
  // Note what does NOT backstop it: apps/api and grafana-sync throw a configuration error
  // naming the instance, but the worker's incremental collector skips an unusable instance
  // and reports the tick as successful with zero points. So a credential-less row is not
  // loud everywhere. Requiring one credential on CREATE only is filed in TODOS.md.
})

// A URL the browser will open must be http(s); new URL() alone accepts
// javascript: and data:, which reach window.open via the deep links.
const httpsOnly = (val: string) => {
  try {
    return /^https?:$/.test(new URL(val).protocol);
  } catch {
    return false;
  }
};

// Dynatrace Configuration schemas
export const createDynatraceConfigSchema = z.object({
  label: z.string().min(1, 'Label is required').max(255, 'Label must be less than 255 characters'),
  host: z.string()
    .min(1, 'Host URL is required')
    .refine(
      (val) => {
        try {
          new URL(val);
          return true;
        } catch {
          return false;
        }
      },
      { message: 'Invalid URL format' }
    ),
  // Deliberately NOT given the httpsOnly refine: host is read-only in the edit
    // dialog, and a SUT-imported row (which bypasses DTO validation) with a
    // scheme-less host would make the whole form unsubmittable on a field the
    // user cannot fix. The server validates host via validateExternalUrl.
  // Only http(s): the client URL is handed straight to window.open, so a
  // javascript:/data: value would be an XSS vector. The API's @IsUrl rejects
  // these too — this is the matching client-side guard.
  clientUrl: z.string().url('Invalid URL format')
    .refine(httpsOnly, { message: 'URL must start with http:// or https://' })
    .optional().or(z.literal('')),
  // Optional at the schema level because the edit dialog sends it blank to mean
  // "keep the existing token"; handleCreate enforces it on the create path.
  apiToken: z.string()
    .min(10, 'API token must be at least 10 characters')
    .optional().or(z.literal('')),
  platformApiToken: z.string().optional(),
  dynatraceType: z.enum(['saas', 'managed']).optional().default('saas'),
  useProxy: z.boolean().optional(),
})

// Pyroscope Instance schemas
export const createPyroscopeInstanceSchema = z.object({
  label: z.string().min(1, 'Label is required').max(255, 'Label must be less than 255 characters'),
  pyroscopeUrl: z.string().url('Invalid URL format'),
  backendUrl: z.string().url('Invalid URL format').optional().or(z.literal('')),
  pyroscopeStandAlone: z.boolean().optional(),
  useProxy: z.boolean().optional(),
  username: z.string().max(255, 'Username must be less than 255 characters').optional(),
  password: z.string().max(1024, 'Password is too long').optional(),
})

// Tracing Instance schemas
export const createTracingInstanceSchema = z.object({
  label: z.string().min(1, 'Label is required').max(255, 'Label must be less than 255 characters'),
  tracingUrl: z.string().url('Invalid URL format'),
  tracingApiUrl: z.string().url('Invalid URL format').optional().or(z.literal('')),
  // Grafana datasource UID of this Tempo. Builds the Explore link a clicked trace point opens; blank leaves it off.
  tempoDatasourceUid: z.string().max(255, 'Datasource UID must be less than 255 characters').optional(),
  tracingUi: z.enum(['tempo', 'jaeger', 'elastic']),
  tracingIframeAllowed: z.boolean(),
  useProxy: z.boolean().optional(),
  // Tempo API credentials. On edit a blank apiKey/password means "keep the stored one".
  apiKey: z.string().optional(),
  clearApiKey: z.boolean().optional(),
  username: z.string().max(255, 'Username must be less than 255 characters').optional(),
  password: z.string().optional(),
  // Edit only: remove the stored password (a blank one means "keep it").
  clearPassword: z.boolean().optional(),
})

// Form field error helper
export type FieldError = {
  message?: string
}

export type FormErrors<T> = Partial<Record<keyof T, FieldError>>

// Type inference helpers
export type SignInFormData = z.infer<typeof signInSchema>
export type SignUpFormData = z.infer<typeof signUpSchema>
export type CreateApiKeyFormData = z.infer<typeof createApiKeySchema>
export type CreateGrafanaInstanceFormData = z.infer<typeof createGrafanaInstanceSchema>
export type CreateDynatraceConfigFormData = z.infer<typeof createDynatraceConfigSchema>
/**
 * The pre-parse shape. `dynatraceType` is `.optional().default('saas')`, so zod's input
 * and output types differ: the field is optional going in and present coming out.
 * `useForm` needs the input type for its field values and the output type for what the
 * resolver produces — see useDynatraceIntegration.
 */
export type CreateDynatraceConfigFormInput = z.input<typeof createDynatraceConfigSchema>
export type CreatePyroscopeInstanceFormData = z.infer<typeof createPyroscopeInstanceSchema>
export type CreateTracingInstanceFormData = z.infer<typeof createTracingInstanceSchema>