package com.billbull.backend.inventory.warehouse;

import com.billbull.backend.common.BaseEntity;
import com.billbull.backend.settings.branch.Branch;

import jakarta.persistence.*;

@Entity
@Table(name = "warehouses")
@com.fasterxml.jackson.annotation.JsonIgnoreProperties({ "hibernateLazyInitializer", "handler" })
public class Warehouse extends BaseEntity {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(nullable = false, length = 150)
    private String name;

    @Column(nullable = false, length = 50)
    private String type;

    @Column(nullable = false, length = 300)
    private String address;

    @Column(nullable = false, length = 20)
    private String status; // Active / Inactive

    private Integer capacity;

    private Integer utilization;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "branch_id")
    @com.fasterxml.jackson.annotation.JsonIgnore
    private Branch branch;

    /** Null = inherit Inventory Settings' default. See {@link LocationControlMode}. Flyway V157. */
    @Enumerated(EnumType.STRING)
    @Column(name = "location_control", length = 30)
    private LocationControlMode locationControl;

    /**
     * System bin that BIN_MANAGED receipts fall back to. Created on first need by
     * {@link ReceivingLocationService}; it cannot be deleted while it is this warehouse's
     * receiving bin.
     */
    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "receiving_bin_id")
    @com.fasterxml.jackson.annotation.JsonIgnore
    private Bin receivingBin;

    // ===== Getters & Setters =====

    public LocationControlMode getLocationControl() {
        return locationControl;
    }

    public void setLocationControl(LocationControlMode locationControl) {
        this.locationControl = locationControl;
    }

    public Bin getReceivingBin() {
        return receivingBin;
    }

    public void setReceivingBin(Bin receivingBin) {
        this.receivingBin = receivingBin;
    }

    public Long getId() {
        return id;
    }

    public void setId(Long id) {
        this.id = id;
    }

    public String getName() {
        return name;
    }

    public void setName(String name) {
        this.name = name;
    }

    public String getType() {
        return type;
    }

    public void setType(String type) {
        this.type = type;
    }

    public String getAddress() {
        return address;
    }

    public void setAddress(String address) {
        this.address = address;
    }

    public String getStatus() {
        return status;
    }

    public void setStatus(String status) {
        this.status = status;
    }

    public Integer getCapacity() {
        return capacity;
    }

    public void setCapacity(Integer capacity) {
        this.capacity = capacity;
    }

    public Integer getUtilization() {
        return utilization;
    }

    public void setUtilization(Integer utilization) {
        this.utilization = utilization;
    }

    public Branch getBranch() {
        return branch;
    }

    public void setBranch(Branch branch) {
        this.branch = branch;
    }
}
