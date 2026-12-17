import fs from 'fs'
import path from 'path'
import { sanitizeProjectName } from './generate-folders'
import { ApiLayer } from '../shared/api-layer'

import writeUtils from '../../templates/lib/utils'
import writeSchemaDiagramLib from '../../templates/lib/schema-diagram'
import writeSchemaDiagramLayoutLib from '../../templates/lib/schema-diagram-layout'
import writeNotify from '../../templates/lib/notify'
import writeAcarajeRoutes from '../../templates/lib/acaraje-routes'
import writeViewPaths from '../../templates/lib/views/paths'

import writeConnectionBadgeComponent from '../../templates/components/connection-badge'
import writeSidebarComponent from '../../templates/components/sidebar'
import writeTopbarComponent from '../../templates/components/topbar'

import writeQueryProviderComponent from '../../templates/components/providers/query-provider'
import writeTrpcQueryProviderComponent from '../../templates/trpc/providers/query-provider'

import writeCrudOverviewApiCalls from '../../templates/components/routes/crud/[[api-calls]]'
import writeCrudOverviewContent from '../../templates/components/routes/crud/index'
import writeDynamicForm from '../../templates/components/routes/crud/dynamic-form'
import writeCrudListApiCalls from '../../templates/components/routes/crud/[model]/[[api-calls]]'
import writeCrudListContent from '../../templates/components/routes/crud/[model]/index'
import writeDeleteModal from '../../templates/components/routes/crud/[model]/delete-modal'
import writeDeleteOutcome from '../../templates/components/routes/crud/[model]/delete-outcome'
import writeUndoToast from '../../templates/components/routes/crud/[model]/undo-toast'
import writeDuplicateModal from '../../templates/components/routes/crud/[model]/duplicate-modal'
import writeBulkUpdatePanel from '../../templates/components/routes/crud/[model]/bulk-update-panel'
import writeExportDialog from '../../templates/components/routes/crud/[model]/export-dialog'
import writeImportDialog from '../../templates/components/routes/crud/[model]/import-dialog'
import writeFilterBar from '../../templates/components/routes/crud/[model]/filter-bar'
import writeCrudNewApiCalls from '../../templates/components/routes/crud/[model]/new/[[api-calls]]'
import writeCrudNewContent from '../../templates/components/routes/crud/[model]/new/index'
import writeCrudEditApiCalls from '../../templates/components/routes/crud/[model]/edit/[[api-calls]]'
import writeCrudEditContent from '../../templates/components/routes/crud/[model]/edit/index'
import writeRecordHistory from '../../templates/components/routes/crud/[model]/edit/record-history'
import writeRevertEdit from '../../templates/components/routes/crud/[model]/edit/revert-edit'

import writeDashboardApiCalls from '../../templates/components/routes/dashboard/[[api-calls]]'
import writeDashboardContent from '../../templates/components/routes/dashboard/index'
import writeDashboardModelsSection from '../../templates/components/routes/dashboard/models'
import writeDashboardStatCards from '../../templates/components/routes/dashboard/stat-cards'

import writeDriveApiCalls from '../../templates/components/routes/drive/[[api-calls]]'
import writeFilesToUpload from '../../templates/components/routes/drive/files-to-upload'
import writeFolderTree from '../../templates/components/routes/drive/folder-tree'
import writeDrivePage from '../../templates/components/routes/drive/index'
import writeSelectDriveComponent from '../../templates/components/routes/drive/select-drive'
import writeDriveStorageError from '../../templates/components/routes/drive/storage-error'
import writeTargetFolderComponent from '../../templates/components/routes/drive/target-folder'
import writeDriveViewApiCalls from '../../templates/components/routes/drive/view/[[api-calls]]'
import writeFolderBreadcrumbs from '../../templates/components/routes/drive/view/folder-breadcrumbs'
import writeFolderContentsTable from '../../templates/components/routes/drive/view/folder-contents-table'
import writeDriveFolderBrowser from '../../templates/components/routes/drive/view/index'

import writeLoginForm, { LoginField } from '../../templates/components/routes/login/login-form'

import writeRelationsApiCalls from '../../templates/components/routes/relations/[[api-calls]]'
import writeRelationsContent from '../../templates/components/routes/relations/index'
import writeRelationModelCard from '../../templates/components/routes/relations/relation-model-card'
import writeRelationsConstants from '../../templates/components/routes/relations/relations-constants'

import writeRoutinesApiCalls from '../../templates/components/routes/routines/[[api-calls]]'
import writeRoutinesContent from '../../templates/components/routes/routines/index'
import writeRoutineDetail from '../../templates/components/routes/routines/detail'
import writeViewsContent from '../../templates/components/routes/views/index'
import writeViewRowsContent from '../../templates/components/routes/views/view-rows'
import writeViewEditor from '../../templates/components/routes/views/editor'
import writeDial from '../../templates/components/routes/graph/dial'
import writeDialLayout from '../../templates/lib/graph/dial'
import writeGraphSkeleton from '../../templates/components/routes/graph/skeleton'
import writeGraphTags from '../../templates/components/routes/graph/tags'
import writeGraphDetails from '../../templates/components/routes/graph/details'
import writeGraphWorkspace from '../../templates/components/routes/graph/workspace'
import writeGraphExplore from '../../templates/lib/graph/explore'
import writeGraphContent from '../../templates/components/routes/graph/index'
import writeGraphCanvas from '../../templates/components/routes/graph/canvas'
import writeGraphLayout from '../../templates/lib/graph/layout'
import writeSchemasApiCalls from '../../templates/components/routes/schemas/[[api-calls]]'
import writeSchemaEnumsTab from '../../templates/components/routes/schemas/enums'
import writeSchemasContent from '../../templates/components/routes/schemas/index'
import writeSchemaModelsTab from '../../templates/components/routes/schemas/models'
import writeSchemaMetadata from '../../templates/components/routes/schemas/metadata'
import writeSchemaModelViewer from '../../templates/components/routes/schemas/viewer'
import writeSchemaDiagramView from '../../templates/components/routes/schemas/diagram'
import writeDiagramCard from '../../templates/components/routes/schemas/diagram-card'

import writeTriggersContent from '../../templates/components/routes/triggers/index'
import writeTriggerDetail from '../../templates/components/routes/triggers/detail'
import writeTriggerEditor from '../../templates/components/routes/triggers/editor'
import writeAuditCaptureEditor from '../../templates/components/routes/triggers/audit-editor'

import writeSeederApiCallsComponent from '../../templates/components/routes/seeder/[[api-calls]]'
import writeSeederConfigPanelComponent from '../../templates/components/routes/seeder/config-panel'
import writeSeederIndexComponent from '../../templates/components/routes/seeder/index'

import writeSkeletonsComponent from '../../templates/components/routes/skeletons'

import writeAuditLogsContent from '../../templates/components/routes/audit/index'
import writeAuditEventDetail from '../../templates/components/routes/audit/event-detail'
import writeAuditFormat from '../../templates/components/routes/audit/audit-format'

import writeButtonComponent from '../../templates/components/ui/button'
import writeCardComponent from '../../templates/components/ui/card'
import writeCheckboxComponent from '../../templates/components/ui/checkbox'
import writeConfirmDialog from '../../templates/components/ui/confirm-dialog'
import writeInputComponent from '../../templates/components/ui/input'
import writeSelectComponent from '../../templates/components/ui/select'
import writeSkeletonComponent from '../../templates/components/ui/skeleton'
import writeTableComponent from '../../templates/components/ui/table'
import writeTabsComponent from '../../templates/components/ui/tabs'
import writeTextareaComponent from '../../templates/components/ui/textarea'
import writeToastComponent from '../../templates/components/ui/toast'
import writeTooltipComponent from '../../templates/components/ui/tooltip'
import writeFileField from '../../templates/components/routes/crud/fields/file-field'
import writeFilePickerDialog from '../../templates/components/routes/crud/fields/file-picker-dialog'
import writeColorField from '../../templates/components/routes/crud/fields/color-field'
import writePickerUpload from '../../templates/components/routes/crud/fields/picker-upload'
import writeFilePreview from '../../templates/components/routes/crud/fields/file-preview'
import writePresetBar from '../../templates/components/presets/preset-bar'
import writeTableControls from '../../templates/components/presets/table-controls'
import writeUseTableSettings from '../../templates/components/presets/use-table-settings'

// Relative output path (under components/) -> the write function producing that file's content.
// Mirrors templates/components/ 1:1, dropping the "templates/" prefix.
const COMPONENT_FILES: Record<string, () => { toString(): string }> = {
  'connection-badge.tsx': writeConnectionBadgeComponent,
  'sidebar.tsx': writeSidebarComponent,
  'topbar.tsx': writeTopbarComponent,


  'presets/preset-bar.tsx': writePresetBar,
  'presets/table-controls.tsx': writeTableControls,
  'presets/use-table-settings.ts': writeUseTableSettings,

  'routes/crud/[[api-calls]].tsx': writeCrudOverviewApiCalls,
  'routes/crud/index.tsx': writeCrudOverviewContent,
  'routes/crud/dynamic-form.tsx': writeDynamicForm,
  'routes/crud/[model]/[[api-calls]].tsx': writeCrudListApiCalls,
  'routes/crud/[model]/index.tsx': writeCrudListContent,
  'routes/crud/[model]/delete-modal.tsx': writeDeleteModal,
  'routes/crud/[model]/delete-outcome.ts': writeDeleteOutcome,
  'routes/crud/[model]/undo-toast.ts': writeUndoToast,
  'routes/crud/[model]/duplicate-modal.tsx': writeDuplicateModal,
  'routes/crud/[model]/bulk-update-panel.tsx': writeBulkUpdatePanel,
  'routes/crud/[model]/export-dialog.tsx': writeExportDialog,
  'routes/crud/[model]/import-dialog.tsx': writeImportDialog,
  'routes/crud/[model]/filter-bar.tsx': writeFilterBar,
  'routes/crud/[model]/new/[[api-calls]].tsx': writeCrudNewApiCalls,
  'routes/crud/[model]/new/index.tsx': writeCrudNewContent,
  'routes/crud/[model]/edit/[[api-calls]].tsx': writeCrudEditApiCalls,
  'routes/crud/[model]/edit/index.tsx': writeCrudEditContent,
  'routes/crud/[model]/edit/record-history.tsx': writeRecordHistory,
  'routes/crud/[model]/edit/revert-edit.tsx': writeRevertEdit,
  'routes/crud/fields/file-field.tsx': writeFileField,
  'routes/crud/fields/file-picker-dialog.tsx': writeFilePickerDialog,
  'routes/crud/fields/color-field.tsx': writeColorField,
  'routes/crud/fields/picker-upload.tsx': writePickerUpload,
  'routes/crud/fields/file-preview.tsx': writeFilePreview,

  'routes/audit/index.tsx': writeAuditLogsContent,
  'routes/audit/event-detail.tsx': writeAuditEventDetail,
  'routes/audit/audit-format.ts': writeAuditFormat,

  'routes/dashboard/[[api-calls]].tsx': writeDashboardApiCalls,
  'routes/dashboard/index.tsx': writeDashboardContent,
  'routes/dashboard/models.tsx': writeDashboardModelsSection,
  'routes/dashboard/stat-cards.tsx': writeDashboardStatCards,

  'routes/drive/[[api-calls]].tsx': writeDriveApiCalls,
  'routes/drive/files-to-upload.tsx': writeFilesToUpload,
  'routes/drive/folder-tree.tsx': writeFolderTree,
  'routes/drive/index.tsx': writeDrivePage,
  'routes/drive/select-drive.tsx': writeSelectDriveComponent,
  'routes/drive/storage-error.tsx': writeDriveStorageError,
  'routes/drive/target-folder.tsx': writeTargetFolderComponent,
  'routes/drive/view/[[api-calls]].tsx': writeDriveViewApiCalls,
  'routes/drive/view/folder-breadcrumbs.tsx': writeFolderBreadcrumbs,
  'routes/drive/view/folder-contents-table.tsx': writeFolderContentsTable,
  'routes/drive/view/index.tsx': writeDriveFolderBrowser,

  'routes/login/login-form.tsx': writeLoginForm,

  'routes/relations/[[api-calls]].tsx': writeRelationsApiCalls,
  'routes/relations/index.tsx': writeRelationsContent,
  'routes/relations/relation-model-card.tsx': writeRelationModelCard,
  'routes/relations/relations-constants.ts': writeRelationsConstants,

  'routes/routines/[[api-calls]].tsx': writeRoutinesApiCalls,
  'routes/routines/detail.tsx': writeRoutineDetail,
  'routes/routines/index.tsx': writeRoutinesContent,
  'routes/views/index.tsx': writeViewsContent,
  'routes/views/view-rows.tsx': writeViewRowsContent,
  'routes/views/editor.tsx': writeViewEditor,

  'routes/graph/dial.tsx': writeDial,
  'routes/graph/skeleton.tsx': writeGraphSkeleton,
  'routes/graph/tags.tsx': writeGraphTags,
  'routes/graph/details.tsx': writeGraphDetails,
  'routes/graph/workspace.tsx': writeGraphWorkspace,
  'routes/graph/index.tsx': writeGraphContent,
  'routes/graph/canvas.tsx': writeGraphCanvas,
  'routes/schemas/[[api-calls]].tsx': writeSchemasApiCalls,
  'routes/schemas/enums.tsx': writeSchemaEnumsTab,
  'routes/schemas/index.tsx': writeSchemasContent,
  'routes/schemas/metadata.tsx': writeSchemaMetadata,
  'routes/schemas/models.tsx': writeSchemaModelsTab,
  'routes/schemas/viewer.tsx': writeSchemaModelViewer,
  'routes/schemas/diagram.tsx': writeSchemaDiagramView,
  'routes/schemas/diagram-card.tsx': writeDiagramCard,

  'routes/triggers/index.tsx': writeTriggersContent,
  'routes/triggers/detail.tsx': writeTriggerDetail,
  'routes/triggers/editor.tsx': writeTriggerEditor,
  'routes/triggers/audit-editor.tsx': writeAuditCaptureEditor,

  'routes/seeder/[[api-calls]].tsx': writeSeederApiCallsComponent,
  'routes/seeder/config-panel.tsx': writeSeederConfigPanelComponent,
  'routes/seeder/index.tsx': writeSeederIndexComponent,

  'routes/skeletons.tsx': writeSkeletonsComponent,

  'ui/button.tsx': writeButtonComponent,
  'ui/card.tsx': writeCardComponent,
  'ui/checkbox.tsx': writeCheckboxComponent,
  'ui/confirm-dialog.tsx': writeConfirmDialog,
  'ui/input.tsx': writeInputComponent,
  'ui/select.tsx': writeSelectComponent,
  'ui/skeleton.tsx': writeSkeletonComponent,
  'ui/table.tsx': writeTableComponent,
  'ui/tabs.tsx': writeTabsComponent,
  'ui/textarea.tsx': writeTextareaComponent,
  'ui/toast.tsx': writeToastComponent,
  'ui/tooltip.tsx': writeTooltipComponent,
}

// Same output path and export name (QueryProvider) in both flavors, so app/layout.tsx is shared.
// The tRPC one also mounts TRPCProvider on top of the shared QueryClient.
const QUERY_PROVIDER_FILES: Record<ApiLayer, () => { toString(): string }> = {
  rest: writeQueryProviderComponent,
  trpc: writeTrpcQueryProviderComponent,
}

export function generateComponents(
  name: string,
  api: ApiLayer = "rest",
  baseDir: string = process.cwd(),
  // A Better Auth panel's login field (its sign-in identifiers); the .env admin's username otherwise.
  loginField?: LoginField,
): void {
  const componentsDir = path.join(baseDir, "components")

  const componentFiles = {
    ...COMPONENT_FILES,
    'sidebar.tsx': () => writeSidebarComponent(!!loginField),
    'routes/crud/dynamic-form.tsx': () => writeDynamicForm(!!loginField),
    'providers/query-provider.tsx': QUERY_PROVIDER_FILES[api],
    'routes/login/login-form.tsx': () => writeLoginForm(loginField),
  }
  for (const [relativePath, write] of Object.entries(componentFiles)) {
    const outPath = path.join(componentsDir, relativePath)
    fs.mkdirSync(path.dirname(outPath), { recursive: true })
    fs.writeFileSync(outPath, write().toString())
  }

  // Nearly every component above imports cn (and some import getFieldTypeColor/
  // getRelationTypeColor) from "@/lib/utils", and sidebar.tsx/topbar.tsx/several route components import
  // acarajePath from "@/lib/acaraje-routes" — write both alongside the components that need them
  // rather than adding a whole separate step for two files.
  const libDir = path.join(baseDir, "lib")
  fs.mkdirSync(libDir, { recursive: true })
  fs.writeFileSync(path.join(libDir, "utils.ts"), writeUtils().toString())
  // The notification API components/ui/toast.tsx renders and every action flow reports through.
  fs.writeFileSync(path.join(libDir, "notify.ts"), writeNotify().toString())
  // The Models diagram's cards and edges, mapped from the Schemas and Relations responses.
  fs.writeFileSync(path.join(libDir, "schema-diagram.ts"), writeSchemaDiagramLib().toString())
  fs.writeFileSync(path.join(libDir, "schema-diagram-layout.ts"), writeSchemaDiagramLayoutLib().toString())
  const graphDir = path.join(libDir, "graph")
  fs.mkdirSync(graphDir, { recursive: true })
  fs.writeFileSync(path.join(graphDir, "dial.ts"), writeDialLayout().toString())
  fs.writeFileSync(path.join(graphDir, "explore.ts"), writeGraphExplore().toString())
  fs.writeFileSync(path.join(graphDir, "layout.ts"), writeGraphLayout().toString())
  // acarajePath must resolve under the same app/<projectName>/... folder the pages actually get
  // generated under (see generate-front-end.ts) — never hardcoded to "acaraje".
  fs.writeFileSync(path.join(libDir, "acaraje-routes.ts"), writeAcarajeRoutes(sanitizeProjectName(name)).toString())
  // The Database Views pages' URLs, used by the sidebar and the views pages.
  fs.mkdirSync(path.join(libDir, "views"), { recursive: true })
  fs.writeFileSync(path.join(libDir, "views", "paths.ts"), writeViewPaths().toString())
}
