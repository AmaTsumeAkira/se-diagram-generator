export const API_KEY_LS_KEY = 'diagram-ai-api-key'
export const API_URL_LS_KEY = 'diagram-ai-api-url'
export const MODEL_LS_KEY = 'diagram-ai-model'
export const THINKING_LS_KEY = 'diagram-ai-thinking'

export const DEFAULT_API_URL = 'https://opencode.ai/zen/go/v1/chat/completions'
export const DEFAULT_MODEL = 'deepseek-v4-pro'

export function getApiKey(): string {
  try {
    return localStorage.getItem(API_KEY_LS_KEY) || ''
  } catch {
    return ''
  }
}

export function getApiUrl(): string {
  try {
    return localStorage.getItem(API_URL_LS_KEY) || DEFAULT_API_URL
  } catch {
    // Never switch to the default provider if a custom setting cannot be read.
    return ''
  }
}

export function getAiModel(): string {
  try {
    return localStorage.getItem(MODEL_LS_KEY) || DEFAULT_MODEL
  } catch {
    return DEFAULT_MODEL
  }
}

export function getAiThinking(): boolean {
  try {
    const val = localStorage.getItem(THINKING_LS_KEY)
    return val === null ? true : val === 'true'
  } catch {
    return true
  }
}

// A local-only choice must survive changing tabs and reloading the app.
const LOCAL_SQL_KEY = 'diagram-sql-local-only'

export function isAiSqlEnabled(): boolean {
  try {
    return !!getApiKey() && localStorage.getItem(LOCAL_SQL_KEY) !== 'true'
  } catch {
    return false
  }
}

export function saveAiSqlEnabled(enabled: boolean) {
  try {
    localStorage.setItem(LOCAL_SQL_KEY, String(!enabled))
  } catch { /* The in-memory preference still applies for this session. */ }
}
