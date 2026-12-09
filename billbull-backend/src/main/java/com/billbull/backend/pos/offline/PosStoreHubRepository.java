package com.billbull.backend.pos.offline;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Repository;

/** SQL for {@code pos_store_hubs} (V162). */
@Repository
public class PosStoreHubRepository {

    public record Hub(UUID id, Long branchId, String name, String spki, String publicKeySha256, String status,
                      String enrolledAt, String lastDepositAt) {}

    private static final String COLUMNS =
            "id, branch_id, name, public_key_spki, public_key_sha256, status, enrolled_at, last_deposit_at";

    private static final RowMapper<Hub> MAPPER = (rs, n) -> {
        OffsetDateTime enrolled = rs.getObject("enrolled_at", OffsetDateTime.class);
        OffsetDateTime deposit = rs.getObject("last_deposit_at", OffsetDateTime.class);
        return new Hub(rs.getObject("id", UUID.class), rs.getLong("branch_id"), rs.getString("name"),
                rs.getString("public_key_spki"), rs.getString("public_key_sha256"), rs.getString("status"),
                enrolled == null ? null : enrolled.toInstant().toString(),
                deposit == null ? null : deposit.toInstant().toString());
    };

    private final JdbcTemplate jdbc;

    public PosStoreHubRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public Optional<Hub> find(UUID id) {
        return jdbc.query("SELECT " + COLUMNS + " FROM pos_store_hubs WHERE id = ?", MAPPER, id).stream().findFirst();
    }

    public Optional<Hub> findByPublicKeyHash(String sha256) {
        return jdbc.query("SELECT " + COLUMNS + " FROM pos_store_hubs WHERE public_key_sha256 = ?", MAPPER, sha256)
                .stream().findFirst();
    }

    public List<Hub> findForBranch(Long branchId) {
        return jdbc.query("SELECT " + COLUMNS + " FROM pos_store_hubs WHERE branch_id = ? ORDER BY enrolled_at", MAPPER,
                branchId);
    }

    public void insert(UUID id, Long branchId, String name, String spki, String sha256, String enrolledBy) {
        jdbc.update("INSERT INTO pos_store_hubs (id, branch_id, name, public_key_spki, public_key_sha256, status, "
                + "enrolled_by) VALUES (?, ?, ?, ?, ?, 'ACTIVE', ?)", id, branchId, name, spki, sha256, enrolledBy);
    }

    public int revoke(UUID id, String by, String reason) {
        return jdbc.update("UPDATE pos_store_hubs SET status = 'REVOKED', revoked_by = ?, revoked_at = now(), "
                + "revoke_reason = ? WHERE id = ? AND status = 'ACTIVE'", by, reason, id);
    }

    public void touchDeposit(UUID id) {
        jdbc.update("UPDATE pos_store_hubs SET last_deposit_at = now() WHERE id = ?", id);
    }
}
