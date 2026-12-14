// An in-memory stand-in for the File System Access API's directory handles, failing the way
// browsers do: NotFoundError for a missing entry, TypeMismatchError for the wrong kind. A file's
// content is a string; a folder is a Tree.

export type Tree = { [name: string]: Tree | string };



export const domError = (name: string) => Object.assign(new Error(name), { name });

export function directoryHandle(name: string, tree: Tree, options: { denyWrites?: boolean } = {}): any {
  return {
    kind: "directory",
    name,
    async getDirectoryHandle(child: string, { create = false } = {}) {
      if (!(child in tree)) {
        if (!create) throw domError("NotFoundError");
        if (options.denyWrites) throw domError("NotAllowedError");
        tree[child] = {};
      }
      if (typeof tree[child] === "string") throw domError("TypeMismatchError");
      return directoryHandle(child, tree[child] as Tree, options);
    },
    async getFileHandle(child: string, { create = false } = {}) {
      if (!(child in tree) && !create) throw domError("NotFoundError");
      if (typeof tree[child] === "object") throw domError("TypeMismatchError");
      return {
        kind: "file",
        name: child,
        async getFile() {
          const content = typeof tree[child] === "string" ? (tree[child] as string) : "";
          return { text: async () => content };
        },
        async createWritable() {
          let content = "";
          return {
            async write(data: string) {
              content += data;
            },
            async close() {
              tree[child] = content;
            },
          };
        },
      };
    },
    async *keys() {
      for (const key of Object.keys(tree)) yield key;
    },
  };
}
