//! The same dispatch decides the synchronous wallet path and the external gateway.
use super::{
    domain::{field, scale},
    integration::{self, Gateway},
};
use crate::domain::*;
#[derive(Clone, Copy, PartialEq, Debug)]
pub(crate) enum PaymentProvider {
    Balance,
    Stripe,
    Crypto,
    Wise,
}
impl PaymentProvider {
    pub(crate) fn select(value: &str) -> Result<Self> {
        match value {
            "balance" => Ok(Self::Balance),
            "stripe" => Ok(Self::Stripe),
            "crypto" => Ok(Self::Crypto),
            "wise" => Ok(Self::Wise),
            _ => Err(Error::Invalid),
        }
    }
    pub(crate) fn authorize(self, order: &V, external: bool) -> Result<()> {
        let cents = |k| field(order, k)?.parse::<i64>().map_err(|_| Error::Invalid);
        let total = cents("expected_total")?;
        let wallet = cents("wallet")?;
        if total < 1 || wallet < 0 || wallet > total {
            return Err(Error::Invalid);
        }
        if self == Self::Balance {
            if wallet != total {
                return Err(Error::Conflict);
            }
            if order["kind"] == "topup" {
                return Err(Error::Invalid);
            }
        } else if !external || wallet == total {
            return Err(Error::Denied);
        }
        if self == Self::Crypto {
            scale(field(order, "asset")?, field(order, "network")?)?;
        } else if !order["network"].is_null() || !order["asset"].is_null() {
            return Err(Error::Invalid);
        }
        Ok(())
    }
    pub(super) fn gateway(self, environment: &str) -> Result<Box<dyn Gateway>> {
        if self == Self::Balance {
            return Err(Error::Denied);
        }
        #[cfg(all(feature = "sandbox", debug_assertions))]
        if environment == "sandbox" {
            return Ok(Box::new(integration::sandbox::Sandbox));
        }
        if environment != "live" {
            return Err(Error::Denied);
        }
        match self {
            Self::Stripe => Ok(Box::new(integration::Stripe)),
            Self::Crypto => Ok(Box::new(integration::Crypto)),
            Self::Wise => Ok(Box::new(integration::Wise)),
            Self::Balance => Err(Error::Denied),
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn wallet_never_leaves_the_transaction() {
        let order = json!({"kind":"purchase","expected_total":"207","wallet":"207"});
        assert!(PaymentProvider::Balance.authorize(&order, false).is_ok());
        assert!(PaymentProvider::Balance.gateway("live").is_err());
        assert!(PaymentProvider::Stripe.authorize(&order, true).is_err());
        let mut other = order.clone();
        other["kind"] = "topup".into();
        assert!(PaymentProvider::Balance.authorize(&other, true).is_err());
        other["wallet"] = "0".into();
        assert!(PaymentProvider::Stripe.authorize(&other, false).is_err());
    }
}
