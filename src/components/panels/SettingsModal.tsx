import { API_KEY_LS_KEY, API_URL_LS_KEY, MODEL_LS_KEY, THINKING_LS_KEY, DEFAULT_API_URL, DEFAULT_MODEL, getApiKey, getApiUrl, getAiModel, getAiThinking } from '../../utils/aiSettings'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

interface Props {
  onClose: () => void
}

export default function SettingsModal({ onClose }: Props) {
  const { t } = useTranslation()
  const [apiKey, setApiKey] = useState(getApiKey)
  const [apiUrl, setApiUrl] = useState(getApiUrl)
  const [model, setModel] = useState(getAiModel)
  const [thinking, setThinking] = useState(getAiThinking)
  const [showSaved, setShowSaved] = useState(false)

  const handleSave = () => {
    try {
      localStorage.setItem(API_KEY_LS_KEY, apiKey.trim())
      localStorage.setItem(API_URL_LS_KEY, apiUrl.trim() || DEFAULT_API_URL)
      localStorage.setItem(MODEL_LS_KEY, model || DEFAULT_MODEL)
      localStorage.setItem(THINKING_LS_KEY, String(thinking))
      setShowSaved(true)
      setTimeout(() => setShowSaved(false), 2000)
    } catch (e) {
      console.error('Failed to save settings', e)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30" onClick={onClose}>
      <div className="bg-white rounded-lg shadow-xl w-[520px] flex flex-col" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-3 border-b border-gray-200">
          <h3 className="text-sm font-semibold">{t('settings.title')}</h3>
          <button onClick={onClose} className="text-gray-400 hover:text-black text-lg leading-none">×</button>
        </div>

        <div className="p-5 space-y-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              {t('settings.apiKey')}
            </label>
            <input
              type="password"
              className="w-full text-sm border border-gray-300 rounded px-3 py-2 focus:outline-none focus:ring-1 focus:ring-black"
              placeholder={t('settings.apiKeyPlaceholder')}
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
            />
            <p className="text-xs text-gray-500 mt-1.5">
              {t('settings.apiKeyHint')}
            </p>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              {t('settings.model')}
            </label>
            <select
              className="w-full text-sm border border-gray-300 rounded px-3 py-2 focus:outline-none focus:ring-1 focus:ring-black bg-white mb-2"
              value={model}
              onChange={(e) => setModel(e.target.value)}
            >
              <option value="deepseek-v4-pro">deepseek-v4-pro (推荐, 支持思考模式)</option>
              <option value="deepseek-v4-flash">deepseek-v4-flash (较快)</option>
            </select>
            <label className="flex items-center gap-2 mt-2 cursor-pointer">
              <input
                type="checkbox"
                checked={thinking}
                onChange={(e) => setThinking(e.target.checked)}
                className="rounded border-gray-300 text-black focus:ring-black"
              />
              <span className="text-sm text-gray-700">{t('settings.thinkingMode')}</span>
            </label>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">
              {t('settings.apiUrl')}
            </label>
            <input
              type="text"
              className="w-full text-sm font-mono border border-gray-300 rounded px-3 py-2 focus:outline-none focus:ring-1 focus:ring-black"
              placeholder={DEFAULT_API_URL}
              value={apiUrl}
              onChange={(e) => setApiUrl(e.target.value)}
            />
            <p className="text-xs text-gray-500 mt-1.5">
              {t('settings.apiUrlHint')}
            </p>
          </div>

          <div className="flex items-center gap-3 pt-2">
            <button
              onClick={handleSave}
              className="px-4 py-2 bg-black text-white text-sm font-medium rounded hover:bg-gray-800"
            >
              {t('settings.save')}
            </button>
            {showSaved && <span className="text-xs text-green-600 font-medium">{t('settings.saved')}</span>}
          </div>
        </div>
      </div>
    </div>
  )
}
