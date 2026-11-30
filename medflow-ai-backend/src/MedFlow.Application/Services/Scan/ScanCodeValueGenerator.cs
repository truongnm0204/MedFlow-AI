namespace MedFlow.Application.Services.Scan;

/// <summary>Sinh phần ngẫu nhiên của mã quét; tách interface để test thay bằng chuỗi xác định.</summary>
public interface IScanCodeValueGenerator
{
    string Generate(string prefix);
}

public sealed class ScanCodeValueGenerator : IScanCodeValueGenerator
{
    public string Generate(string prefix) => ScanCodeFormat.Generate(prefix);
}
