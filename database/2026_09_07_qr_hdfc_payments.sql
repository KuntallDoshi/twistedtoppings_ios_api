SET XACT_ABORT ON;

BEGIN TRY
    BEGIN TRANSACTION;

    IF OBJECT_ID(
        N'[TwistedToppings_app].[QRPaymentTransactions]',
        N'U'
    ) IS NULL
    BEGIN
        CREATE TABLE [TwistedToppings_app].[QRPaymentTransactions]
        (
            QRPaymentId INT IDENTITY(1, 1) NOT NULL
                CONSTRAINT PK_QRPaymentTransactions PRIMARY KEY,
            PurchaseRequestId NVARCHAR(120) NOT NULL,
            UserId INT NOT NULL,
            SchemeId INT NOT NULL,
            VoucherId INT NULL,
            Gateway NVARCHAR(30) NOT NULL
                CONSTRAINT DF_QRPaymentTransactions_Gateway DEFAULT N'HDFC',
            GatewayOrderId NVARCHAR(30) NOT NULL,
            ExpectedAmount DECIMAL(18, 2) NOT NULL,
            Currency NVARCHAR(10) NOT NULL
                CONSTRAINT DF_QRPaymentTransactions_Currency DEFAULT N'INR',
            StatusId INT NULL,
            GatewayStatus NVARCHAR(50) NULL,
            TxnId NVARCHAR(150) NULL,
            TxnUuid NVARCHAR(150) NULL,
            PaymentMethodType NVARCHAR(50) NULL,
            PaymentMethod NVARCHAR(100) NULL,
            GatewayReferenceId NVARCHAR(200) NULL,
            Rrn NVARCHAR(100) NULL,
            BankErrorCode NVARCHAR(100) NULL,
            BankErrorMessage NVARCHAR(500) NULL,
            CreatedAt DATETIME2 NOT NULL
                CONSTRAINT DF_QRPaymentTransactions_CreatedAt DEFAULT GETDATE(),
            UpdatedAt DATETIME2 NOT NULL
                CONSTRAINT DF_QRPaymentTransactions_UpdatedAt DEFAULT GETDATE(),

            CONSTRAINT UQ_QRPaymentTransactions_PurchaseRequestId
                UNIQUE (PurchaseRequestId),
            CONSTRAINT UQ_QRPaymentTransactions_GatewayOrderId
                UNIQUE (GatewayOrderId),
            CONSTRAINT FK_QRPaymentTransactions_Users
                FOREIGN KEY (UserId)
                REFERENCES [TwistedToppings_app].[Users] (UserId),
            CONSTRAINT FK_QRPaymentTransactions_QRSchemes
                FOREIGN KEY (SchemeId)
                REFERENCES [TwistedToppings_app].[QRSchemes] (SchemeId),
            CONSTRAINT FK_QRPaymentTransactions_UserVouchers
                FOREIGN KEY (VoucherId)
                REFERENCES [TwistedToppings_app].[UserVouchers] (VoucherId)
        );

        CREATE INDEX IX_QRPaymentTransactions_UserId_CreatedAt
            ON [TwistedToppings_app].[QRPaymentTransactions]
            (UserId, CreatedAt DESC);
    END;

    COMMIT TRANSACTION;
END TRY
BEGIN CATCH
    IF @@TRANCOUNT > 0
        ROLLBACK TRANSACTION;

    THROW;
END CATCH;
