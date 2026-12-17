import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { QrCode } from 'lucide-react'
import ModalFrame from './panels/ModalFrame'
import wxQr from '../../wx.png'

export default function PromoPopup() {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const services = t('promo.services', { returnObjects: true }) as string[]
  return <>
    <button type="button" className="toolbar-action contact-action" onClick={() => setOpen(true)}
      aria-label={t('promo.open')} title={t('promo.open')} aria-haspopup="dialog">
      <QrCode size={17} aria-hidden /><span>{t('promo.open')}</span>
    </button>
    {open && <ModalFrame title={t('promo.title')} icon={QrCode} width={350} onClose={() => setOpen(false)}>
      <div className="text-center">
        <img src={wxQr} alt={t('promo.qrAlt')} className="mx-auto size-48 max-w-full rounded-lg border border-slate-100 object-contain" />
        <p className="my-4 text-sm text-slate-600">{t('promo.scanHint')}</p>
        <ul className="flex flex-wrap justify-center gap-1.5">
          {services.map(s => <li key={s} className="rounded-md bg-indigo-50 px-2 py-1 text-xs text-indigo-700">{s}</li>)}
        </ul>
        <p className="mt-4 text-xs text-slate-500">{t('promo.note')}</p>
      </div>
    </ModalFrame>}
  </>
}
