output "platform_gateway_id" {
  description = "Resource ID of the platform API Management gateway."
  value       = data.azurerm_api_management.apim_itn_platform_api.id
}

output "communications_api_name" {
  description = "Name of the Communications AppBackend API on the platform API Management gateway."
  value       = azurerm_api_management_api.communications.name
}