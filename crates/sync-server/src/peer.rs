//! Who a connection comes from: the canonical client address of the per-IP limits and the
//! proxy-trust rule (`TRUST_PROXY`, `TRUSTED_PROXIES`). Shared by `app::client_ip` (per
//! request) and the drain budget of `linger` (per connection).

use std::net::IpAddr;

use crate::config::Config;

/// Canonical form for limits: IPv4-mapped IPv6 becomes IPv4 (so it matches IPv4 CIDRs) and an
/// IPv6 client is reduced to its /64, so rotating addresses inside one prefix share a bucket.
pub(crate) fn canonical(ip: IpAddr) -> IpAddr {
    match ip.to_canonical() {
        IpAddr::V6(v6) => IpAddr::V6((u128::from(v6) & !(u128::MAX >> 64)).into()),
        v4 => v4,
    }
}

/// Whether `ip` is a trusted proxy: `TRUST_PROXY` is on and `ip` (IPv4-mapped IPv6 read as
/// IPv4) is inside `TRUSTED_PROXIES`. Only a trusted proxy's `X-Forwarded-For` is believed.
pub(crate) fn is_trusted_proxy(config: &Config, ip: IpAddr) -> bool {
    let ip = ip.to_canonical();
    config.trust_proxy && config.trusted_proxies.iter().any(|c| c.contains(ip))
}
