/**
 * Element factory for Satori. Builds plain objects with the shape of a React
 * element instead of using JSX, so the renderer needs no React and no
 * @types/react (see docs/14-pago-images-plan.md, section 2.2).
 */
export type Style = Record<string, string | number>;

export type Child = Node | string | null | false | undefined;

export interface Node {
  type: string;
  key: null; // makes Node a structural ReactElement for satori's ReactNode parameter (section 2.2)
  props: { style?: Style; children?: Node | string | (Node | string)[]; [attr: string]: unknown };
}

export function h(
  type: string,
  props: Record<string, unknown> | null,
  ...children: (Child | Child[])[]
): Node {
  const kept = children
    .flat()
    .filter((c): c is Node | string => c !== null && c !== false && c !== undefined);
  const [only] = kept;
  // A single text child stays a string: Satori applies ellipsis only to text without inline children.
  return {
    type,
    key: null,
    props: { ...props, children: kept.length === 1 && only !== undefined ? only : kept },
  };
}
