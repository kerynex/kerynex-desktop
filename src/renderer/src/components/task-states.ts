import { TaskState } from '@gen/api/v1/task_service_pb'

export const states: Record<number, [string, string]> = {
  [TaskState.QUEUED]: ['Queued', '排队中'],
  [TaskState.RUNNING]: ['Drafting', '生成草稿中'],
  [TaskState.PENDING]: ['Review on Android', '等待手机审批'],
  [TaskState.APPROVED]: ['Approved · delivering', '已批准，正在交付'],
  [TaskState.SUCCEEDED]: ['Delivered', '已交付'],
  [TaskState.REJECTED]: ['Rejected', '已拒绝'],
  [TaskState.EXPIRED]: ['Expired', '已过期'],
  [TaskState.CANCELLED]: ['Cancelled', '已停止'],
  [TaskState.FAILED]: ['Failed', '执行失败'],
  [TaskState.REVOKED]: ['Access revoked', '授权失效']
}
