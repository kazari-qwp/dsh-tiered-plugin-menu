// DSH 0.4 moved the workspace directory into its default environment.
interface WorkspaceDirectory { path?: string; defaultEnvironmentId?: string }
interface WorkspaceSource {
  environments?: { mainDirectory(id: string): string }
  list(): readonly (WorkspaceDirectory & { id: string; title: string })[]
}

export function workspaceDirectory(registry: WorkspaceSource, workspace: WorkspaceDirectory): string | undefined {
  if (workspace.defaultEnvironmentId && registry.environments) {
    return registry.environments.mainDirectory(workspace.defaultEnvironmentId)
  }
  return workspace.path
}

export function workspaceFolders(registry: WorkspaceSource, entries = registry.list()) {
  return entries.map(workspace => ({
    id: String(workspace.id), title: workspace.title, path: workspaceDirectory(registry, workspace) ?? '',
  }))
}

/** Same directory boundaries as DSH's Workspace Tree, including Windows paths. */
function folderPath(path: string): string {
  const windows = /^[A-Za-z]:[/\\]/.test(path) || path.startsWith('\\\\')
  return (windows ? path.replaceAll('\\', '/') : path).replace(/\/+$/, '')
}

export function parentWorkspace<T extends { id: string; path: string }>(id: string, workspaces: T[]): T | undefined {
  const workspace = workspaces.find(item => item.id === id)
  if (!workspace?.path) return undefined
  // Multiple environments can share a directory. Peers must not inherit from one another.
  const path = folderPath(workspace.path)
  return owningWorkspace(workspace.path, workspaces.filter(item => item.path && folderPath(item.path) !== path))
}

/** A session keeps its cwd after workspace deletion; use the nearest remaining folder. */
export function owningWorkspace<T extends { path: string }>(cwd: string, workspaces: T[]): T | undefined {
  if (!cwd) return undefined
  const path = folderPath(cwd)
  return workspaces.filter(item => {
    if (!item.path) return false
    const parent = folderPath(item.path)
    return path === parent || path.startsWith(`${parent}/`)
  }).sort((a, b) => folderPath(b.path).length - folderPath(a.path).length)[0]
}
