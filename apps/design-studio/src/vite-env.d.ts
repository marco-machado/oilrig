declare module 'virtual:studio-exports' {
  const modules: Record<string, string> & import('./portable/sandbox.ts').Runtime;
  export default modules;
}
