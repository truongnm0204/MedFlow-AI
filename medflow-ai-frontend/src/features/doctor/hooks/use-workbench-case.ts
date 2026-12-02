import { useWorkbenchActions, type WorkbenchActions } from './use-workbench-actions';
import { useWorkbenchData, type WorkbenchData } from './use-workbench-data';

export interface WorkbenchCaseController extends WorkbenchData, WorkbenchActions {}

/** Ghép dữ liệu nền và hành động của bàn khám thành một controller cho phần render. */
export function useWorkbenchCase(
  explicitPermissions?: readonly string[] | null,
): WorkbenchCaseController {
  const data = useWorkbenchData(explicitPermissions);
  const actions = useWorkbenchActions(data);
  return { ...data, ...actions };
}
