const warn = console.warn.bind(console)
console.warn = (...args: unknown[]) => {
  if (String(args[0] ?? '').includes('bigint: Failed to load bindings')) return
  warn(...args)
}
