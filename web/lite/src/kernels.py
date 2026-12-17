"""Generate a fixed tiled matrix multiply, embedded during build."""


def projection():
    """Read each eight-element input tile once and reuse it across eight rows."""
    M = 8
    depth = 8
    variables = (
        [f"v{i}" for i in range(depth)] + [f"s{i}" for i in range(M)] + [f"p{i}" for i in range(M)] + ["blocks"]
    )
    rows = [
        f"var {', '.join(variables)};",
        f"blocks=rows-rows%{M};",
        f"for(j=0;j<blocks;j+={M})" + "{",
    ]
    rows.extend(f"s{i}=b[j+{i}];p{i}=(j+{i})*depth;" for i in range(M))
    rows.append("end=start+bulk;")
    rows.append("for(k=start;k<end;k+=8){")
    rows.append("".join(f"v{i}=x[k+{i}];" for i in range(depth)))
    for i in range(M):
        rows.append(f"s{i}+=" + "+".join(f"v{j}*w[p{i}+{j}]" for j in range(depth)) + f";p{i}+=8;")
    rows.append("}")
    rows.append("for(;k<start+depth;k++){")
    rows.append("".join(f"s{i}+=x[k]*w[p{i}++];" for i in range(M)))
    rows.append("}")
    rows.extend(f"y[i*rows+j+{m}]=activation?s{m}/(1+Math.exp(-s{m})):s{m};" for m in range(M))
    rows.append("}")
    rows.append("for(;j<rows;j++){")
    return "\n".join(rows)
