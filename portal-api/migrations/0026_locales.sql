-- Extend only the original setup projection. Published operator copy wins.
CREATE OR REPLACE VIEW live_site WITH (security_barrier=true) AS
  SELECT revision, config->>'name' AS name, (CASE WHEN b.author='setup' AND b.expected=0 THEN
          '{"ja":"世界ともっと手軽につながる","ko":"세상과 더 쉽게 연결하세요","ru":"Простой доступ к миру"}'::jsonb
          ELSE '{}'::jsonb END)|| (config->'slogans') AS slogans,
         config->>'logo' AS logo,
         coalesce(nullif(config->>'mail',''),config->>'name') AS sender,
         coalesce(nullif(config->>'prefix',''),config->>'name') AS prefix
  FROM publications p JOIN brand_versions b ON p.version_id=b.id
  ORDER BY revision DESC LIMIT 1;

-- Existing receipt snapshots remain untouched.
UPDATE commerce_policy SET terms=terms||jsonb_build_object(
'renew',(terms->'renew')||'{"ja": "更新すると利用期間が延長され、使用済み通信量は引き継がれます。", "ko": "갱신하면 기간이 연장되며 기존 사용량은 유지됩니다.", "ru": "Продление увеличивает срок действия без сброса трафика."}'::jsonb,
'purchase',(terms->'purchase')||'{"ja": "入金確認後に開通処理を開始します。有効期限はサービスで確認できます。", "ko": "결제 확인 후 개통됩니다. 각 만료일은 서비스에서 확인하세요.", "ru": "После подтверждения оплаты начнётся активация. Срок действия указан в разделе услуг."}'::jsonb,
'topup',(terms->'topup')||'{"ja": "入金確認後、米ドル残高に反映します。チャージだけでは開通しません。", "ko": "입금 확인 후 달러 잔액에 반영됩니다. 충전만으로는 개통되지 않습니다.", "ru": "После подтверждения сумма поступит на баланс в USD. Пополнение не активирует тариф."}'::jsonb);
