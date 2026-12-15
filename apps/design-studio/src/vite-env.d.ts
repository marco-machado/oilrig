declare module 'virtual:studio-exports' {
  const modules: Record<string, string> & import('@oilrig/model-studio').Runtime;
  export default modules;
}
