use serde::Serialize;

/// A Linux distribution Qubit knows how to run locally.
///
/// Images are official ones published by each project (or by Docker's
/// Official Images program). Sizes are *not* hardcoded: the container engine
/// shows the real download size while pulling.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Distro {
    pub id: &'static str,
    pub name: &'static str,
    pub version: &'static str,
    pub description: &'static str,
    pub image: &'static str,
    pub package_manager: &'static str,
    /// Name used by `wsl --install -d`, when Microsoft publishes one.
    pub wsl_name: Option<&'static str>,
    pub color: &'static str,
    pub note: Option<&'static str>,
}

pub const CATALOG: &[Distro] = &[
    Distro { id: "ubuntu", name: "Ubuntu", version: "24.04 LTS", description: "General development", image: "docker.io/library/ubuntu:24.04", package_manager: "apt", wsl_name: Some("Ubuntu-24.04"), color: "#E95420", note: None },
    Distro { id: "debian", name: "Debian", version: "12", description: "Stable environments", image: "docker.io/library/debian:12", package_manager: "apt", wsl_name: Some("Debian"), color: "#A80030", note: None },
    Distro { id: "fedora", name: "Fedora", version: "latest", description: "Modern Linux tooling", image: "registry.fedoraproject.org/fedora:latest", package_manager: "dnf", wsl_name: None, color: "#51A2DA", note: None },
    Distro { id: "ubi", name: "Red Hat UBI", version: "9", description: "Enterprise development", image: "registry.access.redhat.com/ubi9/ubi:latest", package_manager: "dnf", wsl_name: None, color: "#EE0000", note: Some("Universal Base Image: freely redistributable subset of RHEL. Full RHEL needs a Red Hat subscription.") },
    Distro { id: "centos", name: "CentOS Stream", version: "9", description: "Server development", image: "quay.io/centos/centos:stream9", package_manager: "dnf", wsl_name: None, color: "#932279", note: None },
    Distro { id: "rocky", name: "Rocky Linux", version: "9", description: "Enterprise servers", image: "docker.io/library/rockylinux:9", package_manager: "dnf", wsl_name: None, color: "#10B981", note: None },
    Distro { id: "alma", name: "AlmaLinux", version: "9", description: "Enterprise workloads", image: "docker.io/library/almalinux:9", package_manager: "dnf", wsl_name: Some("AlmaLinux-9"), color: "#0F4266", note: None },
    Distro { id: "oracle", name: "Oracle Linux", version: "9", description: "Cloud development", image: "docker.io/library/oraclelinux:9", package_manager: "dnf", wsl_name: Some("OracleLinux_9_1"), color: "#C74634", note: None },
    Distro { id: "arch", name: "Arch Linux", version: "rolling", description: "Rolling release", image: "docker.io/library/archlinux:latest", package_manager: "pacman", wsl_name: Some("archlinux"), color: "#1793D1", note: Some("x86_64 only") },
    Distro { id: "alpine", name: "Alpine Linux", version: "3", description: "Ultra-lightweight", image: "docker.io/library/alpine:3", package_manager: "apk", wsl_name: None, color: "#0D597F", note: None },
    Distro { id: "opensuse", name: "openSUSE", version: "Tumbleweed", description: "Linux development", image: "registry.opensuse.org/opensuse/tumbleweed:latest", package_manager: "zypper", wsl_name: Some("openSUSE-Tumbleweed"), color: "#73BA25", note: None },
    Distro { id: "kali", name: "Kali Linux", version: "rolling", description: "Security research", image: "docker.io/kalilinux/kali-rolling:latest", package_manager: "apt", wsl_name: Some("kali-linux"), color: "#367BF0", note: Some("Minimal image; install tool metapackages with apt as needed.") },
    Distro { id: "amazon", name: "Amazon Linux", version: "2023", description: "AWS-compatible userland", image: "public.ecr.aws/amazonlinux/amazonlinux:2023", package_manager: "dnf", wsl_name: None, color: "#FF9900", note: None },
    Distro { id: "nixos", name: "Nix", version: "latest", description: "Reproducible packages", image: "docker.io/nixos/nix:latest", package_manager: "nix", wsl_name: None, color: "#5277C3", note: Some("Nix package manager on a minimal base, not a full NixOS system.") },
    Distro { id: "gentoo", name: "Gentoo", version: "stage3", description: "Source-based", image: "docker.io/gentoo/stage3:latest", package_manager: "emerge", wsl_name: None, color: "#54487A", note: None },
];

pub fn find(id: &str) -> Option<&'static Distro> {
    CATALOG.iter().find(|d| d.id == id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_unique_and_images_pinned_to_registries() {
        let mut ids: Vec<_> = CATALOG.iter().map(|d| d.id).collect();
        ids.sort();
        ids.dedup();
        assert_eq!(ids.len(), CATALOG.len());
        for d in CATALOG {
            assert!(
                d.image.contains('/') && d.image.contains(':'),
                "{} must be a fully qualified image",
                d.id
            );
            assert!(d.color.starts_with('#'));
        }
        assert!(find("ubuntu").is_some());
    }
}
