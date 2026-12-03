output "platform_gateway_id" {
  description = "Resource ID of the platform API Management gateway."
  value       = data.azurerm_api_management.apim_itn_platform_api.id
}