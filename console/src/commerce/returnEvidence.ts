import { txt } from "../locale";
import type { Order } from "./orderModel";
import { dollars } from "./useCommerce";

export function wiseEvidence(
  refund: Order["refunds"][number],
  amount?: string,
) {
  const debits = refund.debits ?? [];
  if (debits.length) {
    return {
      blocked: !!amount && debits.some((d) => d.minor !== amount),
      hint: txt(
        "已有银行借记，金额须完全匹配",
        "Match the verified bank debit exactly",
      ),
    };
  }
  const due = BigInt(refund.external);
  const fifth = due / 5n;
  const limit = fifth < 100n ? 100n : fifth > 10000n ? 10000n : fifth;
  const low = due > limit ? due - limit : 1n;
  const high = due + limit;
  const outside = !!amount && (BigInt(amount) < low || BigInt(amount) > high);
  const range =
    txt(
      "无银行借记凭证时，双向容限 20%（最低 1 美元，最高 100 美元）",
      "Without a bank debit, allow ±20% (minimum $1, maximum $100)",
    ) +
    " · USD " +
    dollars(String(low)) +
    " – " +
    dollars(String(high));
  // A manual receipt without a bound transfer cannot preload its debit.
  // Only the server can match evidence against the newly entered ID.
  if (!refund.external_id && outside) {
    return {
      blocked: false,
      hint:
        range +
        txt(
          "。金额超出容限。请填写退回流水号，提交时系统会查验银行借记，金额完全匹配后才能申请复核。",
          ". Outside tolerance. Enter the return ID. Submission requires an exact match with the bank debit for that ID.",
        ),
    };
  }
  return { blocked: outside, hint: range };
}
