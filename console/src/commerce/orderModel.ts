import { txt } from "../locale";
export type Order = {
  id: string;
  customer_id: string;
  kind: string;
  status: string;
  total: string;
  wallet: string;
  external: string;
  channel: string;
  sandbox: boolean;
  created_at: string;
  reference: string;
  recipient: string;
  revision: number;
  refunded: string;
  wallet_refunded: string;
  job?: string;
  attempts: number;
  job_error?: string;
  note?: string;
  items: {
    quantity: number;
    price: string;
    offer: { slug: string; months: number };
  }[];
  refunds: {
    id: string;
    amount: string;
    wallet: string;
    external: string;
    state: string;
    note?: string;
    observed?: string;
    external_id?: string;
    attempts?: number;
    actor?: string;
    reason?: string;
    next_at?: string;
    deadline?: string;
    created_at: string;
    debits?: { event: string; minor: string }[];
  }[];
  resolutions: {
    id: string;
    state: string;
    action: string;
    proposer: string;
    reviewer?: string;
    evidence: string;
    verification?: string;
    reason: string;
    decision?: string;
    external_id?: string;
    observed?: string;
  }[];
  exceptions: {
    id: string;
    transaction_id: string;
    cause: string;
    amount: string;
    resolved_at?: string;
    evidence: { atoms?: string; asset?: string; network?: string };
  }[];
  reviews: {
    id: string;
    state: string;
    transaction_id: string;
    evidence: string;
    proposer: string;
    reviewer: string | null;
  }[];
};
export const labels: Record<string, string> = {
  pending: txt("待付款", "Awaiting payment"),
  processing: txt("确认中", "Confirming"),
  review: txt("待复核", "In review"),
  paid: txt("待开通", "Paid"),
  fulfilled: txt("已完成", "Complete"),
  expired: txt("已超时", "Expired"),
  canceled: txt("已取消", "Canceled"),
  failed: txt("支付失败", "Failed"),
  refunding: txt("退款中", "Refunding"),
  refunded: txt("已退款", "Refunded"),
};
export const kinds: Record<string, string> = {
  purchase: txt("购买", "Purchase"),
  renew: txt("续费", "Renewal"),
  topup: txt("充值", "Top-up"),
};

const terms: Record<string, string> = {
  ...labels,
  stripe: txt("银行卡", "Card"),
  crypto: txt("数字货币", "Crypto"),
  balance: txt("账户余额", "Wallet"),
  wise: txt("Wise", "Wise"),
  done: txt("已完成", "Done"),
  ready: txt("等待执行", "Ready"),
  leased: txt("执行中", "In progress"),
  retry: txt("等待重试", "Retry queued"),
  blocked: txt("已暂停", "Paused"),
  alert: txt("履约告警", "Delivery alert"),
  manual: txt("人工核销", "Manual review"),
  review: txt("待复核", "Review"),
  proposed: txt("待复核", "Proposed"),
  rejected: txt("已驳回", "Rejected"),
  approved: txt("已批准", "Approved"),
  matched: txt("自动匹配", "Matched"),
  superseded: txt("已失效", "Superseded"),
  reconciling: txt("核对中", "Reconciling"),
  late: txt("迟到款", "Late payment"),
  reference: txt("附言不符", "Reference mismatch"),
  amount: txt("金额不符", "Amount mismatch"),
  intent: txt("支付单不符", "Invoice mismatch"),
  chain: txt("链上异常", "Chain mismatch"),
  closed: txt("关单后到账", "Closed order"),
  recipient: txt("收款方不符", "Recipient mismatch"),
  unmatched: txt("未匹配", "Unmatched"),
  cancel: txt("取消中", "Canceling"),
  invalid_signature: txt("验签未通过", "Invalid signature"),
  delivery_failed: txt("交付失败", "Delivery failed"),
  delivery_overdue: txt("交付超时", "Delivery overdue"),
  refund_failed: txt("退款失败", "Refund failed"),
  refund_retry: txt("重新查证退款", "Recheck refund"),
  refund_void: txt("核实未退，解除冻结", "Verified no return · release hold"),
  refund_post: txt(
    "核实已退，核销差额并结案",
    "Verify return and settle difference",
  ),
  close_unpaid: txt("核实零实收，关闭订单", "Verified no funds · close order"),
  close_returned: txt("异常款已退回，关闭订单", "Funds returned · close order"),
  exception_returned: txt("异常款已退回，登记凭证", "Record returned funds"),
  succeeded: txt("已退回", "Returned"),
  return_failed: txt("已撤回", "Voided"),
  awaiting_return: txt("等待退款确认", "Awaiting confirmation"),
  transient: txt("稍后重试", "Retry scheduled"),
  retry_limit: txt("已达重试上限", "Retry limit"),
  identity: txt("流水不符", "Transfer mismatch"),
  verified: txt("已核实", "Verified"),
  legacy_unknown: txt("历史结果待查", "Legacy result unknown"),
  debit_difference: txt("借记差额", "Debit difference"),
  difference_written_off: txt("差额已核销", "Difference settled"),
  return_overdue: txt("退款超时", "Overdue return"),
  unknown: txt("结果未知", "Unknown outcome"),
};
export const term = (key: string) =>
  terms[key] ?? txt("待核对", "Check details");
