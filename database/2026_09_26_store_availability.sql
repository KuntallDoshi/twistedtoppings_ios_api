SET XACT_ABORT ON;

BEGIN TRY
    BEGIN TRANSACTION;

    IF OBJECT_ID(
        N'[TwistedToppings_app].[StoreAvailability]',
        N'U'
    ) IS NULL
    BEGIN
        CREATE TABLE [TwistedToppings_app].[StoreAvailability]
        (
            StoreAvailabilityId TINYINT NOT NULL
                CONSTRAINT PK_StoreAvailability PRIMARY KEY,
            IsOpen BIT NOT NULL
                CONSTRAINT DF_StoreAvailability_IsOpen DEFAULT 1,
            ReasonCode NVARCHAR(50) NULL,
            ReasonMessage NVARCHAR(300) NULL,
            ReopensAtUtc DATETIME2 NULL,
            UpdatedByAdminId INT NULL,
            UpdatedAtUtc DATETIME2 NOT NULL
                CONSTRAINT DF_StoreAvailability_UpdatedAtUtc
                DEFAULT SYSUTCDATETIME(),
            CONSTRAINT CK_StoreAvailability_SingleRow
                CHECK (StoreAvailabilityId = 1)
        );
    END;

    IF NOT EXISTS
    (
        SELECT 1
        FROM [TwistedToppings_app].[StoreAvailability]
        WHERE StoreAvailabilityId = 1
    )
    BEGIN
        INSERT INTO [TwistedToppings_app].[StoreAvailability]
        (
            StoreAvailabilityId,
            IsOpen
        )
        VALUES (1, 1);
    END;

    COMMIT TRANSACTION;
END TRY
BEGIN CATCH
    IF @@TRANCOUNT > 0
        ROLLBACK TRANSACTION;

    THROW;
END CATCH;
