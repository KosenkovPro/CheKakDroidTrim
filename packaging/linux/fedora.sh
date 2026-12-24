#!/usr/bin/env bash
# Source this file before starting a disposable RPM test. Only pulling is retried.
image=registry.fedoraproject.org/fedora@sha256:ce6443be3796094b617f566ca7e94c1e11b29e9ebc9942c60b269d31d87fef5b
prepare_fedora() {
    local attempt output status
    if docker image inspect "$image" >/dev/null 2>&1; then return 0; fi
    for attempt in 1 2 3 4; do
        if output=$(timeout 90 docker pull "$image" 2>&1); then
            docker image inspect "$image" >/dev/null
            return $?
        else
            status=$?
        fi
        printf '%s\n' "$output" >&2
        if (( attempt == 4 )) || { (( status != 124 )) && ! grep -Eiq 'context deadline exceeded|timed? ?out|connection reset|temporary failure|unexpected EOF|bad gateway|service unavailable|too many requests' <<<"$output"; }; then
            return "$status"
        fi
        sleep "$((attempt * 5))"
    done
}
