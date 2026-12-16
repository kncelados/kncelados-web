export function readJsonScript<T>(id: string): T | null {
  const element = document.getElementById(id);
  if (!element || !element.textContent) return null;
  try {
    return JSON.parse(element.textContent) as T;
  } catch {
    return null;
  }
}
