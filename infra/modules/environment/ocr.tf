# Text recognition for scanned PDFs in the document sync (src/lib/server/documents/ocr.ts).
#
# Textract reads multi-page PDFs only from S3, so the sync puts each scanned PDF in this private
# bucket, has Textract read it, and deletes it at once. A lifecycle rule removes anything a
# crashed run left behind after a day. The bucket name reaches the sync as OCR_BUCKET through
# the schedule's RunTask overrides (ingest-schedule.tf), so only the scheduled sync runs OCR; the
# mcp service never does. Needs create_task_role: the permissions sit on the task role.

locals {
  ocr_enabled = var.ocr_enabled && var.create_task_role
  ocr_bucket  = "${var.name_prefix}-ocr-${data.aws_caller_identity.current.account_id}"
}

resource "aws_s3_bucket" "ocr" {
  count         = local.ocr_enabled ? 1 : 0
  bucket        = local.ocr_bucket
  force_destroy = true # holds only files being read
  tags          = local.common_tags
}

resource "aws_s3_bucket_public_access_block" "ocr" {
  count                   = local.ocr_enabled ? 1 : 0
  bucket                  = aws_s3_bucket.ocr[0].id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "ocr" {
  count  = local.ocr_enabled ? 1 : 0
  bucket = aws_s3_bucket.ocr[0].id
  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "ocr" {
  count  = local.ocr_enabled ? 1 : 0
  bucket = aws_s3_bucket.ocr[0].id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "ocr" {
  count  = local.ocr_enabled ? 1 : 0
  bucket = aws_s3_bucket.ocr[0].id
  rule {
    id     = "expire-leftovers"
    status = "Enabled"
    filter {}
    expiration {
      days = 1
    }
    abort_incomplete_multipart_upload {
      days_after_initiation = 1
    }
  }
}

resource "aws_s3_bucket_policy" "ocr" {
  count  = local.ocr_enabled ? 1 : 0
  bucket = aws_s3_bucket.ocr[0].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid       = "DenyInsecureTransport"
      Effect    = "Deny"
      Principal = "*"
      Action    = "s3:*"
      Resource  = [aws_s3_bucket.ocr[0].arn, "${aws_s3_bucket.ocr[0].arn}/*"]
      Condition = { Bool = { "aws:SecureTransport" = "false" } }
    }]
  })
  depends_on = [aws_s3_bucket_public_access_block.ocr]
}

# Textract's asynchronous text detection has no resource-level permissions, so "*". Textract
# reads the S3 object with the caller's credentials, hence GetObject on the bucket.
resource "aws_iam_role_policy" "task_ocr" {
  count = local.ocr_enabled ? 1 : 0
  name  = "${var.name_prefix}-ocr"
  role  = aws_iam_role.task[0].id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "DetectText"
        Effect   = "Allow"
        Action   = ["textract:StartDocumentTextDetection", "textract:GetDocumentTextDetection"]
        Resource = "*"
      },
      {
        Sid      = "OcrBucketObjects"
        Effect   = "Allow"
        Action   = ["s3:PutObject", "s3:GetObject", "s3:DeleteObject"]
        Resource = "${aws_s3_bucket.ocr[0].arn}/ocr/*"
      }
    ]
  })
}
