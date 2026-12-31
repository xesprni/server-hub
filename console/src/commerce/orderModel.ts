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
