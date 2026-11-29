package com.billbull.backend.inventory.putaway;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;

import com.billbull.backend.common.BaseEntity;
import com.billbull.backend.inventory.warehouse.Warehouse;

import jakarta.persistence.CascadeType;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.FetchType;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.OneToMany;
import jakarta.persistence.OrderBy;
import jakarta.persistence.Table;

/**
 * One putaway or bin-to-bin move inside a single warehouse. Append-only: a move is never edited
 * or deleted; moving stock back is a new move. Flyway V159.
 */
@Entity
@Table(name = "bin_moves")
public class BinMove extends BaseEntity {

    public static final String TYPE_PUTAWAY = "PUTAWAY";
    public static final String TYPE_BIN_MOVE = "BIN_MOVE";

    @Column(name = "move_no", length = 30)
    private String moveNo;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "warehouse_id", nullable = false)
    private Warehouse warehouse;

    @Column(name = "branch_id")
    private Long branchId;

    /** PUTAWAY (out of a warehouse's RECEIVING bin) or BIN_MOVE (any other bin). */
    @Column(name = "move_type", nullable = false, length = 20)
    private String moveType;

    @Column(name = "remarks", length = 500)
    private String remarks;

    @Column(name = "moved_by", length = 150)
    private String movedBy;

    @Column(name = "moved_at", nullable = false)
    private LocalDateTime movedAt;

    @OneToMany(mappedBy = "move", cascade = CascadeType.ALL, orphanRemoval = true)
    @OrderBy("id ASC")
    private List<BinMoveLine> lines = new ArrayList<>();

    public String getMoveNo() { return moveNo; }
    public void setMoveNo(String moveNo) { this.moveNo = moveNo; }
    public Warehouse getWarehouse() { return warehouse; }
    public void setWarehouse(Warehouse warehouse) { this.warehouse = warehouse; }
    public Long getBranchId() { return branchId; }
    public void setBranchId(Long branchId) { this.branchId = branchId; }
    public String getMoveType() { return moveType; }
    public void setMoveType(String moveType) { this.moveType = moveType; }
    public String getRemarks() { return remarks; }
    public void setRemarks(String remarks) { this.remarks = remarks; }
    public String getMovedBy() { return movedBy; }
    public void setMovedBy(String movedBy) { this.movedBy = movedBy; }
    public LocalDateTime getMovedAt() { return movedAt; }
    public void setMovedAt(LocalDateTime movedAt) { this.movedAt = movedAt; }
    public List<BinMoveLine> getLines() { return lines; }
    public void setLines(List<BinMoveLine> lines) { this.lines = lines; }
}
