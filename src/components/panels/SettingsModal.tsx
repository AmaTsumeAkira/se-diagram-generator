import { useId, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, ChevronDown, Eye, EyeOff, KeyRound, Save, Settings2 } from 'lucide-react'
import {
  API_KEY_LS_KEY, API_URL_LS_KEY, MODEL_LS_KEY, THINKING_LS_KEY, DEFAULT_API_URL, DEFAULT_MODEL,
  getApiKey, getApiUrl, getAiModel, getAiThinking,
} from '../../utils/aiSettings'
import ModalFrame from './ModalFrame'

interface Props {
  onClose: () => void
}

export default function SettingsModal({ onClose }: Props) {
  const { t, i18n } = useTranslation()
  const en = i18n.language.startsWith('en')
  const formId = useId()
  const [apiKey, setApiKey] = useState(getApiKey)
  const [apiUrl, setApiUrl] = useState(getApiUrl)
  const [model, setModel] = useState(getAiModel)
  const [thinking, setThinking] = useState(getAiThinking)
  const [showKey, setShowKey] = useState(false)
  const [result, setResult] = useState<'saved' | 'failed' | null>(null)

  const handleSave = (event: FormEvent) => {
    event.preventDefault()
    const next = [
      [API_URL_LS_KEY, apiUrl.trim() || DEFAULT_API_URL],
      [API_KEY_LS_KEY, apiKey.trim()],
      [MODEL_LS_KEY, model || DEFAULT_MODEL],
      [THINKING_LS_KEY, String(thinking)],
    ]
    try {
      // Keep the previous endpoint and key together if a storage write fails.
      const previous = next.map(([key]) => localStorage.getItem(key))
      let written = 0
      try {
        for (const [key, value] of next) {
          localStorage.setItem(key, value)
          written++
        }
      } catch (error) {
        while (written > 0) {
          const key = next[--written][0]
          const value = previous[written]
          if (value === null) localStorage.removeItem(key)
          else localStorage.setItem(key, value)
        }
        throw error
      }
      setApiUrl(apiUrl.trim() || DEFAULT_API_URL)
      setShowKey(false)
      setResult('saved')
    } catch {
      setResult('failed')
    }
  }

  const visibilityLabel = showKey
    ? en ? 'Hide API key' : '隐藏 API Key'
    : en ? 'Show API key' : '显示 API Key'

  return (
    <ModalFrame icon={Settings2} title={t('settings.title')} onClose={onClose} footer={
      <>
        {result === 'saved' && <span role="status" className="mr-auto inline-flex items-center gap-1 text-xs text-emerald-700">
          <Check size={15} aria-hidden />{t('settings.saved')}
        </span>}
        {result === 'failed' && <p role="alert" className="mr-auto text-xs text-red-700">
          {en ? 'Could not save settings. Check browser storage.' : '保存失败，请检查浏览器的本地存储权限。'}
        </p>}
        <button type="button" className="dm-button" onClick={onClose}>{t('editor.cancel')}</button>
        <button type="submit" form={formId} className="dm-button dm-primary">
          <Save size={15} aria-hidden />{t('settings.save')}
        </button>
      </>
    }>
      <form id={formId} onSubmit={handleSave} onChange={() => setResult(null)} className="space-y-5">
        <div>
          <label className="dm-label" htmlFor={`${formId}-key`}>{t('settings.apiKey')}</label>
          <div className="dm-key-field">
            <KeyRound size={16} aria-hidden />
            <input id={`${formId}-key`} className="dm-input" type={showKey ? 'text' : 'password'}
              value={apiKey} onChange={event => setApiKey(event.target.value)}
              autoComplete="off" spellCheck={false} placeholder={t('settings.apiKeyPlaceholder')}
              aria-describedby={`${formId}-key-hint`} />
            <button type="button" className="dm-icon-button" title={visibilityLabel} aria-label={visibilityLabel}
              onClick={() => setShowKey(!showKey)}>
              {showKey ? <EyeOff size={16} aria-hidden /> : <Eye size={16} aria-hidden />}
            </button>
          </div>
          <p id={`${formId}-key-hint`} className="dm-caption mt-1.5">{t('settings.apiKeyHint')}</p>
        </div>

        <div>
          <label className="dm-label" htmlFor={`${formId}-model`}>{t('settings.model')}</label>
          <div className="dm-model-field">
            <select id={`${formId}-model`} className="dm-input" value={model} onChange={event => setModel(event.target.value)}>
              <option value="deepseek-v4-pro">deepseek-v4-pro {en ? '(Recommended, supports reasoning)' : '（推荐，支持思考模式）'}</option>
              <option value="deepseek-v4-flash">deepseek-v4-flash {en ? '(Faster)' : '（较快）'}</option>
            </select>
            <ChevronDown size={15} aria-hidden />
          </div>
          <label className="mt-3 flex cursor-pointer items-center justify-between gap-3 text-[13px]">
            {t('settings.thinkingMode')}
            <input className="dm-toggle" type="checkbox" checked={thinking}
              onChange={event => setThinking(event.target.checked)} />
          </label>
        </div>

        <div className="border-t border-[var(--line)] pt-5">
          <label className="dm-label" htmlFor={`${formId}-url`}>{t('settings.apiUrl')}</label>
          <input id={`${formId}-url`} type="url" inputMode="url" className="dm-input mt-2" spellCheck={false}
            value={apiUrl} onChange={event => setApiUrl(event.target.value)}
            placeholder={DEFAULT_API_URL} aria-describedby={`${formId}-url-hint`} />
          <p id={`${formId}-url-hint`} className="dm-caption mt-1.5">{t('settings.apiUrlHint')}</p>
        </div>
      </form>
    </ModalFrame>
  )
}
