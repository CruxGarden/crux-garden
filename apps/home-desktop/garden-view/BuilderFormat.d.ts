export type AppPage = {
  title: string;
  blocks: {
    type: 'copy' | 'task' | 'counter' | 'link';
    text: string;
    target?: number;
  }[];
};
export function privateLinkWarning(title: string, body: string): string | undefined;
export function appPages(
  body: string,
): { pages: AppPage[]; problem?: never } | { problem: string; pages?: never };
