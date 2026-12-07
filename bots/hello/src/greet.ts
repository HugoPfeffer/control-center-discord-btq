/** Pure function behind /hello, kept apart so it has a unit test without Discord. */
export function greet(greeting: string, name: string): string {
  return `${greeting}, ${name}!`;
}
