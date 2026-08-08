try {
  const storedTheme = localStorage.getItem('theme')
  const theme = ['light', 'dark', 'system'].includes(storedTheme) ? storedTheme : 'system'
  const systemIsDark = window.matchMedia('(prefers-color-scheme: dark)').matches
  const resolvedTheme = theme === 'system' ? (systemIsDark ? 'dark' : 'light') : theme
  document.documentElement.classList.add(resolvedTheme)
  document.documentElement.style.colorScheme = resolvedTheme
} catch {
  // The provider applies the fallback after React starts if storage is unavailable.
}
