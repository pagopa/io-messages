resource "azurerm_api_management_api_version_set" "communications_v1" {
  name                = "communications_v1"
  resource_group_name = data.azurerm_api_management.apim_itn_platform_api.resource_group_name
  api_management_name = data.azurerm_api_management.apim_itn_platform_api.name
  display_name        = "Communications AppBackend v1"
  versioning_scheme   = "Segment"
}

resource "azurerm_api_management_api" "communications" {
  name                  = "io-p-communications-api"
  api_management_name   = data.azurerm_api_management.apim_itn_platform_api.name
  resource_group_name   = data.azurerm_api_management.apim_itn_platform_api.resource_group_name
  subscription_required = false

  version_set_id = azurerm_api_management_api_version_set.communications_v1.id
  version        = "v1"
  revision       = 1

  description  = "IO Communications AppBackend API"
  display_name = "Communications AppBackend"
  path         = "api/communication"
  protocols    = ["https"]

  import {
    content_format = "openapi-link"
    content_value  = "https://raw.githubusercontent.com/pagopa/io-messages/6ec8b5044fd6e900710d076d6d782b69076e4f5d/openapi/generated/api_communication.yaml"
  }
}

resource "azurerm_api_management_product_api" "io_communications" {
  api_name            = azurerm_api_management_api.communications.name
  resource_group_name = data.azurerm_api_management.apim_itn_platform_api.resource_group_name
  api_management_name = data.azurerm_api_management.apim_itn_platform_api.name
  product_id          = azurerm_api_management_product.apim_itn_product_io_com.product_id
}

resource "azurerm_api_management_api_policy" "io_communications_base" {
  api_name            = azurerm_api_management_api.communications.name
  api_management_name = data.azurerm_api_management.apim_itn_platform_api.name
  resource_group_name = data.azurerm_api_management.apim_itn_platform_api.resource_group_name

  xml_content = file("${path.module}/api/backend/_api_base_policy.xml")
}


resource "azurerm_api_management_api_operation_policy" "io_communications_get_send_activation" {
  operation_id        = "getSendActivation"
  api_name            = azurerm_api_management_api.communications.name
  api_management_name = data.azurerm_api_management.apim_itn_platform_api.name
  resource_group_name = data.azurerm_api_management.apim_itn_platform_api.resource_group_name

  xml_content = file("${path.module}/api/backend/_pn_communications_policy.xml")
}


resource "azurerm_api_management_api_operation_policy" "io_communications_upsert_send_activation" {
  operation_id        = "upsertSendActivation"
  api_name            = azurerm_api_management_api.communications.name
  api_management_name = data.azurerm_api_management.apim_itn_platform_api.name
  resource_group_name = data.azurerm_api_management.apim_itn_platform_api.resource_group_name

  xml_content = file("${path.module}/api/backend/_pn_communications_policy.xml")
}

resource "azurerm_api_management_api_tag" "io_communications_api_tag" {
  api_id = azurerm_api_management_api.communications.id
  name   = azurerm_api_management_tag.io_communications_tag.name
}

# Override the attachment_url with *attachment_url
resource "azurerm_api_management_api_operation" "wildcard_attachment" {
  operation_id        = "get-attachment-wildcard"
  api_name            = azurerm_api_management_api.communications.name
  api_management_name = data.azurerm_api_management.apim_itn_platform_api.name
  resource_group_name = data.azurerm_api_management.apim_itn_platform_api.resource_group_name

  display_name = "Get Attachment (Wildcard Override)"
  method       = "GET"

  url_template = "/third-party-messages/{id}/attachments/{*attachment_url}"

  template_parameter {
    name     = "id"
    type     = "string"
    required = true
  }

  template_parameter {
    name     = "attachment_url"
    type     = "string"
    required = true
  }
}
