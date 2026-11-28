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

  it('loads an example into the Controllers pane and says what was read', async () => {
    renderApp()
    expect(screen.getByText('Paste or open your controllers to start.')).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Online shop (Java)' }))
    expect(await screen.findByText('Java · 1 controller, 3 other types')).not.toBeNull()
    fireEvent.click(screen.getByRole('tab', { name: 'Contract' }))
    expect(await screen.findByText('6 operations of the code made sure by the contract')).not.toBeNull()
  })

  it('says when a controller already has HTTP of its own', async () => {
    renderApp()
    fireEvent.click(screen.getByRole('button', { name: 'Tasks (NestJS)' }))
    expect(await screen.findByText('TypeScript · 1 controller, 3 other types · 1 with HTTP of its own')).not.toBeNull()
  })

  it('proposes the endpoints, exposes them only once the access is confirmed, and undoes it', async () => {
    renderApp()
    fireEvent.click(screen.getByRole('button', { name: 'Online shop (Java)' }))
    const card = await screen.findByRole('region', { name: 'ProductController' })
    expect(card.querySelectorAll('li').length).toBe(6)
    expect(screen.queryAllByText('Exposed')).toEqual([])
    fireEvent.click(screen.getAllByRole('button', { name: 'Confirm' })[0])
    expect(screen.getAllByText('Exposed').length).toBe(5)
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(screen.queryAllByText('Exposed')).toEqual([])
  })

  it('shows the three parts of the workspace', () => {
    renderApp()
    for (const name of ['Controllers', 'Endpoints', 'Project']) expect(screen.getByRole('region', { name })).not.toBeNull()
    expect(
      screen
        .getAllByRole('tab')
        .map((tab) => tab.textContent)
        .slice(0, 3),
    ).toEqual(['Controllers', 'Endpoints', 'Project'])
  })
})
