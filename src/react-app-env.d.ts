/// <reference types="vite/client" />

declare module "virtual:python-stdlib" {
  const files: Record<string,string>;
  export default files;
}
