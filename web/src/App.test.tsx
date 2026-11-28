// @vitest-environment jsdom
/**
 * Interface tests of the root component: the screen renders with the header and footer of the website.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import App from './App.tsx'
import { I18nProvider } from './i18n/I18nProvider.tsx'

function renderApp() {
  return render(
    <I18nProvider>
      <App />
    </I18nProvider>,
  )
}

describe('App', () => {
  beforeEach(() => {
    localStorage.setItem('lang', 'en')
  })
  // Without vitest globals, Testing Library does not unmount between tests on its own
  afterEach(cleanup)

  it('links the header name to the website', () => {
    renderApp()
    expect(screen.getAllByRole('link', { name: 'Raúl Estévez' })[0].getAttribute('href')).toBe('https://raulesteveza.github.io/')
  })

  it('changes the language of the whole site from the header', () => {
    renderApp()
    fireEvent.click(screen.getByRole('button', { name: 'ES' }))
    expect(screen.getByText('Licencia MIT')).not.toBeNull()
    expect(screen.getByRole('region', { name: 'Controladores' })).not.toBeNull()
    expect(localStorage.getItem('lang')).toBe('es')
  })

  it('presents the tool and says it works locally', () => {
    renderApp()
    expect(screen.getByRole('heading', { level: 1, name: 'Controller2API' })).not.toBeNull()
    expect(screen.getByText('Processed locally')).not.toBeNull()
  })

  it('shows the three parts of the workspace', () => {
    renderApp()
    for (const name of ['Controllers', 'Endpoints', 'Project']) expect(screen.getByRole('region', { name })).not.toBeNull()
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Controllers', 'Endpoints', 'Project'])
  })
})
