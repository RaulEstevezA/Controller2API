/**
 * Presentation of the tool: icon and name and what it does. Styled like the website's windows
 * (personal_web_style layouts/tool-page.md).
 */
import { useI18n } from '../../i18n/useI18n.ts'
import './IntroPanel.css'

/** Window at the top of the page: the first thing a visitor reads. */
export function IntroPanel() {
  const { t } = useI18n()

  return (
    <section className="intro window" aria-labelledby="intro-title">
      <div className="intro__text">
        <div className="intro__title">
          <h1 id="intro-title" className="intro__name">
            {/* Decorative: the accessible name of the title is the tool's name */}
            <img className="intro__icon" src={`${import.meta.env.BASE_URL}favicon.svg`} width="32" height="32" alt="" />
            Controller2API
          </h1>
          <span className="intro__badge">{t.processedLocally}</span>
        </div>
        <p className="intro__subtitle">{t.tagline}</p>
        <p className="intro__description">{t.introDescription}</p>
      </div>
    </section>
  )
}
