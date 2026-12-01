// @vitest-environment jsdom
/**
 * Interface tests of the root component: the screen renders with the header and footer of the website.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import App from './App.tsx'
import { resetTakenAtStart } from './app/handoff.ts'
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
    sessionStorage.clear()
    resetTakenAtStart()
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

  it('writes the HTTP layer once a resource is confirmed, with the notes first', async () => {
    localStorage.removeItem('controller2api.settings')
    renderApp()
    fireEvent.click(screen.getByRole('button', { name: 'Online shop (Java)' }))
    await screen.findByRole('region', { name: 'ProductController' })
    expect(screen.getAllByText('Nothing to write yet: confirm the access of a resource in the Endpoints pane.').length).toBeGreaterThan(0)
    fireEvent.click(screen.getAllByRole('button', { name: 'Confirm' })[0])
    const project = screen.getByRole('region', { name: 'Project' })
    expect(project.querySelector('.project__file')?.textContent).toContain('HTTP-LAYER.md')
    expect(screen.getByRole('button', { name: /Download \.zip/ }).hasAttribute('disabled')).toBe(false)
    expect(screen.getByText('Verified: these settings build and pass their tests in Docker.')).not.toBeNull()
  })

  it('offers only the frameworks of the language and remembers the settings', async () => {
    localStorage.removeItem('controller2api.settings')
    renderApp()
    fireEvent.click(screen.getByRole('button', { name: 'Library (Python)' }))
    await screen.findByRole('region', { name: 'BookController' })
    const framework = screen.getByRole('combobox', { name: 'Framework' }) as HTMLSelectElement
    expect([...framework.options].map((option) => option.textContent)).toEqual(['FastAPI', 'Django REST framework'])
    fireEvent.change(framework, { target: { value: 'djangoRest' } })
    fireEvent.change(screen.getByRole('combobox', { name: 'Authentication' }), { target: { value: 'none' } })
    expect(screen.getByText('Without authentication every endpoint is public: anyone may call them.')).not.toBeNull()
    expect(JSON.parse(localStorage.getItem('controller2api.settings') ?? '{}')).toMatchObject({ framework: 'djangoRest', auth: 'none' })
  })

  it('opens with the controllers CRUD2Controller handed over, saying where they come from', () => {
    const controller = 'package app;\n\npublic class ProductController {\n    public void delete(Long id) {}\n}\n'
    const handoff = {
      format: 'controller-handoff',
      version: 1,
      from: 'crud2controller',
      files: [{ path: 'src/main/java/app/ProductController.java', content: controller }],
      contract: JSON.stringify({ format: 'controller-contract', version: 1, stack: { language: 'java' }, controllers: [], types: [] }),
    }
    sessionStorage.setItem('controller2api.incoming', JSON.stringify(handoff))
    renderApp()
    expect(screen.getByText(/Controllers received from CRUD2Controller · Java · 1 controller/)).not.toBeNull()
    expect(sessionStorage.getItem('controller2api.incoming')).toBeNull()
  })

  it('warns that the minimal application brings files the project may have already', async () => {
    localStorage.setItem('controller2api.settings', JSON.stringify({ hasApp: false }))
    renderApp()
    fireEvent.click(screen.getByRole('button', { name: 'Library (Python)' }))
    await screen.findByRole('region', { name: 'BookController' })
    fireEvent.click(screen.getAllByRole('button', { name: 'Confirm' })[0])
    expect(screen.getByText(/If your project already has .*requirements\.txt/)).not.toBeNull()
  })
})
